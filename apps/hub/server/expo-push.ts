import { z } from "zod";
import { scopesForRole } from "./auth.js";
import type { PendingPushTicket, PushTicketStore } from "./db/push-ticket-store.js";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { PermissionManager } from "./permissions.js";
import { OTHER_PROBLEMS, type PhoneAlerts, phoneAlertId, URGENT_PROBLEMS } from "./phone-alerts.js";
import type { HubAlert, MobilePushRequest } from "./types.js";

export const EXPO_PUSH_TOKEN = /^(?:Exponent|Expo)PushToken\[[^\s\]]+\]$/;

const API_URL = "https://exp.host/--/api/v2/push";
const MAX_BATCH = 100;
const MAX_RECEIPT_BATCH = 300;
const TIMEOUT_MS = 10_000;
/** Expo advises waiting this long, and keeps receipts for a day. */
const RECEIPT_DELAY_MS = 15 * 60_000;
const RECEIPT_POLL_INTERVAL_MS = 5 * 60_000;
const TICKET_EXPIRY_MS = 24 * 60 * 60_000;
const log = createLogger("expo-push");

const resultSchema = z.object({
  status: z.string(),
  message: z.string().optional(),
  details: z.object({ error: z.string().optional() }).nullish(),
});
const ticketsSchema = z.object({
  data: z.array(resultSchema.extend({ id: z.string().optional() })),
});
const receiptsSchema = z.object({ data: z.record(z.string(), resultSchema) });

type PushResult = z.infer<typeof resultSchema>;
export type PushContent = Omit<MobilePushRequest, "alert">;
type Target = Pick<PushRecipient, "token" | "platform">;

export interface ExpoPushOptions {
  accessToken?: string;
  fetchImpl?: typeof fetch;
  tickets?: PushTicketStore;
  now?: () => number;
  receiptPollIntervalMs?: number;
}

export class ExpoPushSink {
  private receiptTimer?: ReturnType<typeof setInterval>;
  private activeReceiptCheck?: Promise<void>;

  constructor(
    private readonly tokens: PushTokenStore,
    private readonly options: ExpoPushOptions = {},
  ) {}

  private get now(): () => number {
    return this.options.now ?? Date.now;
  }

  /** Starts periodic checking of persisted push receipts when a ticket store is configured. */
  start(): void {
    if (!this.options.tickets || this.receiptTimer) return;
    const intervalMs = this.options.receiptPollIntervalMs ?? RECEIPT_POLL_INTERVAL_MS;
    const run = () => {
      void this.processDueReceipts().catch((err: unknown) => {
        log.warn(`checking the receipts failed: ${errorMessage(err)}`);
      });
    };
    run();
    this.receiptTimer = setInterval(run, intervalMs);
    this.receiptTimer.unref?.();
  }

  async stop(): Promise<void> {
    if (this.receiptTimer) {
      clearInterval(this.receiptTimer);
      this.receiptTimer = undefined;
    }
    await this.activeReceiptCheck?.catch(() => {});
  }

  /** Sends to every active device that `isEligible` accepts. Failures are logged, never thrown. */
  async send(
    request: PushContent,
    isEligible: (recipient: PushRecipient) => boolean,
  ): Promise<void> {
    let targets: Target[];
    try {
      const recipients = await this.tokens.listActiveRecipients();
      targets = recipients.filter(isEligible);
    } catch (err) {
      log.warn(`could not list the devices: ${errorMessage(err)}`);
      return;
    }
    for (let start = 0; start < targets.length; start += MAX_BATCH) {
      try {
        await this.sendBatch(targets.slice(start, start + MAX_BATCH), request);
      } catch (err) {
        log.warn(`sending failed: ${errorMessage(err)}`);
      }
    }
  }

  /** Fetches receipts for due persisted tickets, unregisters invalid tokens, and cleans up. */
  async processDueReceipts(): Promise<void> {
    const ticketStore = this.options.tickets;
    if (!ticketStore || this.activeReceiptCheck) return;
    const run = (async () => {
      const nowMs = this.now();
      await ticketStore.pruneExpired(new Date(nowMs - TICKET_EXPIRY_MS));

      while (true) {
        const due = await ticketStore.listDueTickets(new Date(nowMs), MAX_RECEIPT_BATCH);
        if (due.length === 0) break;

        const { data: receipts } = receiptsSchema.parse(
          await this.post("getReceipts", { ids: due.map((ticket) => ticket.ticketId) }),
        );

        const failed: Array<[Target, PushResult]> = [];
        const checkedIds: string[] = [];
        let missing = 0;
        for (const ticket of due) {
          const receipt = receipts[ticket.ticketId];
          if (!receipt) {
            missing += 1;
            continue;
          }
          checkedIds.push(ticket.ticketId);
          if (receipt.status !== "ok") {
            failed.push([{ token: ticket.token, platform: ticket.platform }, receipt]);
          }
        }
        if (missing > 0) log.warn(`Expo has no receipt for ${missing} message(s)`);
        await this.handleFailures("a message was not delivered", failed);
        await ticketStore.deleteTickets(checkedIds);

        // Stop if we fetched fewer than a full page or none were resolved (to avoid spinning).
        if (due.length < MAX_RECEIPT_BATCH || checkedIds.length === 0) break;
      }
    })();
    this.activeReceiptCheck = run;
    try {
      await run;
    } finally {
      if (this.activeReceiptCheck === run) this.activeReceiptCheck = undefined;
    }
  }

  private async sendBatch(targets: Target[], request: PushContent): Promise<void> {
    const { title, body, urgent, data } = request;
    const { data: tickets } = ticketsSchema.parse(
      await this.post(
        "send",
        targets.map(({ token }) => ({
          to: token,
          title,
          body,
          data,
          sound: "default",
          priority: urgent ? "high" : "default",
          channelId: "default",
        })),
      ),
    );

    const rejected: Array<[Target, PushResult]> = [];
    const accepted = new Map<string, Target>();
    // Expo answers with one ticket for each message, in the same order.
    for (const [index, ticket] of tickets.entries()) {
      const target = targets[index];
      if (!target) break;
      if (ticket.status !== "ok") rejected.push([target, ticket]);
      else if (ticket.id) accepted.set(ticket.id, target);
    }

    if (accepted.size > 0) {
      if (this.options.tickets) {
        const nowMs = this.now();
        const rows: PendingPushTicket[] = [...accepted.entries()].map(
          ([ticketId, { token, platform }]) => ({
            ticketId,
            token,
            platform,
            sentAt: new Date(nowMs),
            checkAfter: new Date(nowMs + RECEIPT_DELAY_MS),
          }),
        );
        try {
          await this.options.tickets.saveTickets(rows);
        } catch (err) {
          log.warn(`could not persist push tickets: ${errorMessage(err)}`);
        }
      } else {
        this.scheduleReceiptCheck(accepted);
      }
    }
    await this.handleFailures("Expo rejected a message", rejected);
  }

  /** Fallback when no DB ticket store is configured. */
  private scheduleReceiptCheck(sent: Map<string, Target>): void {
    setTimeout(() => {
      this.checkReceipts(sent).catch((err: unknown) => {
        log.warn(`checking the receipts failed: ${errorMessage(err)}`);
      });
    }, RECEIPT_DELAY_MS).unref();
  }

  private async checkReceipts(sent: Map<string, Target>): Promise<void> {
    const { data: receipts } = receiptsSchema.parse(
      await this.post("getReceipts", { ids: [...sent.keys()] }),
    );
    const failed: Array<[Target, PushResult]> = [];
    let missing = 0;
    for (const [id, target] of sent) {
      const receipt = receipts[id];
      if (!receipt) missing += 1;
      else if (receipt.status !== "ok") failed.push([target, receipt]);
    }
    if (missing > 0) log.warn(`Expo has no receipt for ${missing} message(s)`);
    await this.handleFailures("a message was not delivered", failed);
  }

  private async handleFailures(
    summary: string,
    failures: Array<[Target, PushResult]>,
  ): Promise<void> {
    const unregistered: string[] = [];
    for (const [{ token, platform }, { details, message }] of failures) {
      if (details?.error === "DeviceNotRegistered") unregistered.push(token);
      else log.warn(`${summary} (${platform}): ${details?.error ?? message}`);
    }
    if (unregistered.length === 0) return;
    await this.tokens.deleteTokens(unregistered);
    log.info(`removed ${unregistered.length} unregistered device(s)`);
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    const { accessToken, fetchImpl = fetch } = this.options;
    const response = await fetchImpl(`${API_URL}/${path}`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Expo returned HTTP ${response.status}`);
    return response.json();
  }
}

interface MobilePushOptions {
  sink: Pick<ExpoPushSink, "send">;
  permissions: PermissionManager;
  phoneAlerts: PhoneAlerts;
  hubTitle: string;
}

/** Decides which users' phones a push goes to. */
export class MobilePush {
  constructor(private readonly options: MobilePushOptions) {}

  async pushAlertToAdmins({ plugin, message, urgent }: HubAlert): Promise<void> {
    const { sink, phoneAlerts, hubTitle } = this.options;
    const id = urgent ? URGENT_PROBLEMS : OTHER_PROBLEMS;
    await sink.send(
      { title: hubTitle, body: message, urgent, data: { url: "/system", plugin } },
      ({ userId, role }) => role === "admin" && phoneAlerts.isWanted(userId, id),
    );
  }

  async pushToEligible(pluginId: string, request: MobilePushRequest): Promise<void> {
    const { sink, permissions, phoneAlerts } = this.options;
    const { alert, ...message } = request;
    await sink.send(
      { ...message, data: { ...message.data, plugin: pluginId } },
      ({ userId, role, groups }) => {
        const principal = {
          user: { id: userId, name: "", role, groups },
          scopes: scopesForRole(role),
        };
        return (
          permissions.canAccessPlugin(principal, pluginId, "read") &&
          phoneAlerts.isWanted(userId, phoneAlertId(pluginId, alert))
        );
      },
    );
  }
}
