import { z } from "zod";
import { scopesForRole } from "./auth.js";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { PermissionManager } from "./permissions.js";
import type { HubAlert, MobilePushRequest } from "./types.js";

export const EXPO_PUSH_TOKEN = /^(?:Exponent|Expo)PushToken\[[^\s\]]+\]$/;

const API_URL = "https://exp.host/--/api/v2/push";
const MAX_BATCH = 100;
const TIMEOUT_MS = 10_000;
/** Expo advises waiting this long, and keeps receipts for a day. */
const RECEIPT_DELAY_MS = 15 * 60_000;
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
type Target = Pick<PushRecipient, "token" | "platform">;

export interface ExpoPushOptions {
  accessToken?: string;
  fetchImpl?: typeof fetch;
}

export class ExpoPushSink {
  constructor(
    private readonly tokens: PushTokenStore,
    private readonly options: ExpoPushOptions = {},
  ) {}

  /** Sends to every active device that `isEligible` accepts. Failures are logged, never thrown. */
  async send(
    request: MobilePushRequest,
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

  private async sendBatch(targets: Target[], request: MobilePushRequest): Promise<void> {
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
    if (accepted.size > 0) this.scheduleReceiptCheck(accepted);
    await this.handleFailures("Expo rejected a message", rejected);
  }

  /** A ticket only says that Expo took the message. The receipt has Apple's or Google's answer. */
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

/** Decides which users' phones a push goes to. */
export class MobilePush {
  constructor(
    private readonly sink: Pick<ExpoPushSink, "send">,
    private readonly permissions: PermissionManager,
    private readonly inQuietHours: () => boolean,
  ) {}

  async pushAlertToAdmins({ plugin, message }: HubAlert, hubTitle: string): Promise<void> {
    await this.sink.send(
      {
        title: `${hubTitle}: ${plugin}`,
        body: message,
        urgent: true,
        data: { url: "/system", plugin },
      },
      ({ role }) => role === "admin",
    );
  }

  async pushToEligible(pluginId: string, request: MobilePushRequest): Promise<void> {
    if (!request.urgent && this.inQuietHours()) return;
    await this.sink.send(
      { ...request, data: { ...request.data, plugin: pluginId } },
      ({ userId, role }) =>
        this.permissions.canAccessPlugin(
          { user: { id: userId, name: "", role }, scopes: scopesForRole(role) },
          pluginId,
          "read",
        ),
    );
  }
}
