import { z } from "zod";
import { alertId } from "./alert-dismissals.js";
import type { AlertSnoozes } from "./alert-snoozes.js";
import { scopesForRole } from "./auth.js";
import type { PendingPushTicket, PushTicketStore } from "./db/push-ticket-store.js";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { PermissionManager, Principal } from "./permissions.js";
import { OTHER_PROBLEMS, type PhoneAlerts, phoneAlertId, URGENT_PROBLEMS } from "./phone-alerts.js";
import { DEFAULT_PUSH_PREVIEW_TTL_MS, signPushPreviewToken } from "./push-preview-token.js";
import type { HubAlert, MobilePushRequest, PushPreviewRef } from "./types.js";

export const EXPO_PUSH_TOKEN = /^(?:Exponent|Expo)PushToken\[[^\s\]]+\]$/;

const API_URL = "https://exp.host/--/api/v2/push";
const MAX_BATCH = 100;
const MAX_RECEIPT_BATCH = 300;
const TIMEOUT_MS = 10_000;
/** Expo advises waiting this long, and keeps receipts for a day. */
const RECEIPT_DELAY_MS = 15 * 60_000;
const MISSING_RECEIPT_RETRY_MS = 30 * 60_000;
const RECEIPT_POLL_INTERVAL_MS = 5 * 60_000;
const TICKET_EXPIRY_MS = 24 * 60 * 60_000;
const DEFAULT_MAX_SEND_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 500;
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
const expoErrorBodySchema = z.object({
  errors: z
    .array(z.object({ code: z.string().optional(), message: z.string().optional() }))
    .optional(),
});

type PushResult = z.infer<typeof resultSchema>;
export type PushContent = Omit<MobilePushRequest, "alert"> & {
  /** Names the action buttons the app shows with the push. */
  categoryId?: string;
};
/** Words a push for one device. `null` leaves that device out. */
export type PushContentResolver = (recipient: PushRecipient) => PushContent | null;
interface Delivery {
  target: PushRecipient;
  content: PushContent;
}
type Target = Pick<PushRecipient, "token" | "platform">;
interface FailedDelivery {
  /** No user id, because persisted tickets do not keep one. */
  target: Target;
  result: PushResult;
  sentAt?: Date;
}

class ExpoHttpError extends Error {
  constructor(
    readonly status: number,
    detail?: string,
  ) {
    super(detail ? `Expo returned HTTP ${status} (${detail})` : `Expo returned HTTP ${status}`);
  }
}

function isRetryableSendError(err: unknown, urgent: boolean): boolean {
  if (err instanceof ExpoHttpError) {
    return err.status === 429 || err.status >= 500;
  }
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return urgent;
  }
  // Retry network/transport errors, not malformed response bodies or schema mismatches.
  return !(err instanceof z.ZodError) && !(err instanceof SyntaxError);
}

/** Keeps preview links, and their tokens, out of logs even if an error quotes a message of ours. */
const redactLinks = (text: string): string => text.replace(/https?:\/\/[^\s"']+/g, "[link]");

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

export interface PushPreviewSignParams {
  plugin: string;
  userId: string;
  preview: PushPreviewRef;
}

const snapshotRoute = (plugin: string) =>
  `/api/push-preview/${encodeURIComponent(plugin)}/snapshot`;

/** Where a device with its own credential fetches a preview, relative to the hub's address. */
export function pushPreviewPath(
  plugin: string,
  { eventId, camera, label }: PushPreviewRef,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries({ eventId, camera, label })) {
    if (value) query.set(name, value);
  }
  return query.size > 0 ? `${snapshotRoute(plugin)}?${query}` : snapshotRoute(plugin);
}

/** Makes a link to preview images, if the hub has a web address and a key to sign with. */
function createPreviewUrlSigner(
  publicUrl: string | undefined,
  key: Buffer | undefined,
  now: () => number,
): ((params: PushPreviewSignParams) => string | undefined) | undefined {
  if (!publicUrl || !key || !URL.canParse(publicUrl)) return undefined;
  const base = new URL(publicUrl);
  if (base.protocol !== "http:" && base.protocol !== "https:") return undefined;
  // Without the slash, resolving against the base would drop the last part of its path.
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return ({ plugin, userId, preview }) => {
    try {
      const token = signPushPreviewToken({ ...preview, plugin, userId }, key, { nowMs: now() });
      const url = new URL(snapshotRoute(plugin).slice(1), base);
      url.searchParams.set("token", token);
      return url.toString();
    } catch (err) {
      // The push still goes out, as text only.
      log.warn(`could not sign a preview link: ${errorMessage(err)}`);
      return undefined;
    }
  };
}

export interface ExpoPushOptions {
  accessToken?: string;
  fetchImpl?: typeof fetch;
  tickets?: PushTicketStore;
  now?: () => number;
  receiptPollIntervalMs?: number;
  maxSendRetries?: number;
  retryDelayMs?: number;
  /** The hub's web address, which preview links point at. */
  publicUrl?: string;
  /** Signs preview links. Without it or `publicUrl`, Android pushes carry no image. */
  pushPreviewKey?: Buffer;
}

export class ExpoPushSink {
  private receiptTimer?: ReturnType<typeof setInterval>;
  private activeReceiptCheck?: Promise<void>;
  private readonly signPreviewUrl: ReturnType<typeof createPreviewUrlSigner>;

  constructor(
    private readonly tokens: PushTokenStore,
    private readonly options: ExpoPushOptions = {},
  ) {
    this.signPreviewUrl = createPreviewUrlSigner(
      options.publicUrl,
      options.pushPreviewKey,
      this.now,
    );
  }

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
    content: PushContent | PushContentResolver,
    isEligible: (recipient: PushRecipient) => boolean = () => true,
  ): Promise<void> {
    let deliveries: Delivery[];
    try {
      const recipients = await this.tokens.listActiveRecipients();
      deliveries = recipients.filter(isEligible).flatMap((target) => {
        const own = typeof content === "function" ? content(target) : content;
        return own ? [{ target, content: own }] : [];
      });
    } catch (err) {
      log.warn(`could not prepare the push: ${errorMessage(err)}`);
      return;
    }
    for (let start = 0; start < deliveries.length; start += MAX_BATCH) {
      try {
        await this.sendBatchWithRetry(deliveries.slice(start, start + MAX_BATCH));
      } catch (err) {
        log.warn(`sending failed: ${redactLinks(errorMessage(err))}`);
      }
    }
  }

  /** Fetches receipts for due persisted tickets, unregisters invalid tokens, and cleans up. */
  async processDueReceipts(): Promise<void> {
    const ticketStore = this.options.tickets;
    if (!ticketStore || this.activeReceiptCheck) return;
    const run = (async () => {
      const nowMs = this.now();
      const expired = await ticketStore.pruneExpired(new Date(nowMs - TICKET_EXPIRY_MS));
      if (expired > 0) log.warn(`expired ${expired} Expo push ticket(s) with no receipt`);

      while (true) {
        const due = await ticketStore.listDueTickets(new Date(nowMs), MAX_RECEIPT_BATCH);
        if (due.length === 0) break;

        const { data: receipts } = receiptsSchema.parse(
          await this.post("getReceipts", { ids: due.map((ticket) => ticket.ticketId) }),
        );

        const failed: FailedDelivery[] = [];
        const checkedIds: string[] = [];
        const missingIds: string[] = [];
        for (const ticket of due) {
          const receipt = receipts[ticket.ticketId];
          if (!receipt) {
            missingIds.push(ticket.ticketId);
            continue;
          }
          checkedIds.push(ticket.ticketId);
          if (receipt.status !== "ok") {
            failed.push({
              target: { token: ticket.token, platform: ticket.platform },
              result: receipt,
              sentAt: ticket.sentAt,
            });
          }
        }
        if (missingIds.length > 0) {
          log.debug(`Expo has no receipt yet for ${missingIds.length} message(s)`);
          await ticketStore.rescheduleTickets(
            missingIds,
            new Date(nowMs + MISSING_RECEIPT_RETRY_MS),
          );
        }
        await this.handleFailures("a message was not delivered", failed);
        await ticketStore.deleteTickets(checkedIds);

        if (due.length < MAX_RECEIPT_BATCH) break;
      }
    })();
    this.activeReceiptCheck = run;
    try {
      await run;
    } finally {
      if (this.activeReceiptCheck === run) this.activeReceiptCheck = undefined;
    }
  }

  private async sendBatchWithRetry(deliveries: Delivery[]): Promise<void> {
    const maxRetries = this.options.maxSendRetries ?? DEFAULT_MAX_SEND_RETRIES;
    const baseDelayMs = this.options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    const urgent = deliveries.some(({ content }) => content.urgent);
    let attempt = 0;
    while (true) {
      try {
        await this.sendBatch(deliveries);
        return;
      } catch (err) {
        if (attempt >= maxRetries || !isRetryableSendError(err, urgent)) {
          throw err;
        }
        attempt += 1;
        await delay(baseDelayMs * attempt);
      }
    }
  }

  /** What makes a phone show a preview image with the push. */
  private previewFields(
    { platform, userId }: PushRecipient,
    plugin: string,
    preview: PushPreviewRef,
  ): { mutableContent?: true; richContent?: { image: string }; ttl?: number } {
    // The iOS app fetches the image itself, so no link is put in its message.
    if (platform === "ios") return { mutableContent: true };
    // Legacy Android only: builds without "android-native-fcm", whose messages `toMessage` does not
    // draw. Once those have aged out, delete the rest of this method, the signer and the `ttl`.
    // Keep `push-preview-token.ts` and its route, which Web Push is to use.
    const image = this.signPreviewUrl?.({ plugin, userId, preview });
    if (!image) return {};
    // Expo drops the push rather than deliver it after the link has expired.
    return { richContent: { image }, ttl: Math.floor(DEFAULT_PUSH_PREVIEW_TTL_MS / 1000) };
  }

  /** The message Expo is asked to send to one device. */
  private toMessage({ target, content }: Delivery) {
    const { title, body, urgent, data, preview, categoryId } = content;
    const { plugin } = data;
    const delivery = {
      to: target.token,
      priority: urgent ? "high" : "default",
      channelId: "default",
    };
    if (target.platform === "android" && target.capabilities.includes("android-native-fcm")) {
      // Nothing but data, so that the app's own service draws the push even when it is closed.
      // FCM data holds only strings.
      return {
        ...delivery,
        data: {
          ...data,
          hubRich: "1",
          title,
          body,
          urgent: urgent ? "1" : "0",
          channelId: delivery.channelId,
          ...(categoryId ? { categoryId } : {}),
          ...(preview && plugin ? { previewPath: pushPreviewPath(plugin, preview) } : {}),
        },
      };
    }
    return {
      ...delivery,
      title,
      body,
      data,
      sound: "default",
      ...(categoryId ? { categoryId } : {}),
      ...(preview && plugin ? this.previewFields(target, plugin, preview) : {}),
    };
  }

  private async sendBatch(deliveries: Delivery[]): Promise<void> {
    const { data: tickets } = ticketsSchema.parse(
      await this.post(
        "send",
        deliveries.map((delivery) => this.toMessage(delivery)),
      ),
    );

    if (tickets.length !== deliveries.length) {
      log.warn(`Expo returned ${tickets.length} ticket(s) for ${deliveries.length} message(s)`);
    }

    const rejected: FailedDelivery[] = [];
    const accepted = new Map<string, Target>();
    // Expo answers with one ticket for each message, in the same order.
    for (const [index, ticket] of tickets.entries()) {
      const target = deliveries[index]?.target;
      if (!target) break;
      if (ticket.status !== "ok") rejected.push({ target, result: ticket });
      else if (ticket.id) accepted.set(ticket.id, target);
    }

    if (accepted.size > 0 && this.options.tickets) {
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
    }
    await this.handleFailures("Expo rejected a message", rejected);
  }

  private async handleFailures(summary: string, failures: FailedDelivery[]): Promise<void> {
    const unregisteredImmediate: string[] = [];
    const unregisteredDated: Array<{ token: string; before: Date }> = [];
    for (const { target, result, sentAt } of failures) {
      if (result.details?.error === "DeviceNotRegistered") {
        if (sentAt) unregisteredDated.push({ token: target.token, before: sentAt });
        else unregisteredImmediate.push(target.token);
      } else {
        const reason = result.details?.error ?? redactLinks(result.message ?? "no reason given");
        log.warn(`${summary} (${target.platform}): ${reason}`);
      }
    }
    let removed = 0;
    if (unregisteredImmediate.length > 0) {
      removed += await this.tokens.deleteTokens(unregisteredImmediate);
    }
    if (unregisteredDated.length > 0) {
      if (this.tokens.deleteTokensBefore) {
        removed += await this.tokens.deleteTokensBefore(unregisteredDated);
      } else {
        removed += await this.tokens.deleteTokens(unregisteredDated.map((entry) => entry.token));
      }
    }
    if (removed > 0) log.info(`removed ${removed} unregistered device(s)`);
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
    if (!response.ok) {
      let detail: string | undefined;
      try {
        const parsed = expoErrorBodySchema.safeParse(await response.json());
        const first = parsed.success ? parsed.data.errors?.[0] : undefined;
        detail = first?.code ?? undefined;
      } catch {
        // Ignore non-JSON error bodies.
      }
      throw new ExpoHttpError(response.status, detail);
    }
    return response.json();
  }
}

/** The action buttons a push can carry. The apps register them under these names. */
export const NOTIFICATION_CATEGORIES = {
  doorbell: "frigate-doorbell",
  doorbellWithGate: "frigate-doorbell-gate",
  person: "frigate-person",
  hubAlert: "hub-alert",
} as const;

/** The plugin that the doorbell's unlock button works through. */
const GATE_PLUGIN = "gate-lock";

interface MobilePushOptions {
  sink: Pick<ExpoPushSink, "send">;
  permissions: PermissionManager;
  phoneAlerts: PhoneAlerts;
  alertSnoozes?: AlertSnoozes;
  /** The plugins this hub has loaded. */
  configuredPlugins?: Iterable<string>;
  hubTitle: string;
}

function principalOf({ userId, role, groups }: PushRecipient): Principal {
  return { user: { id: userId, name: "", role, groups }, scopes: scopesForRole(role) };
}

/** Decides which users' phones a push goes to, and what each of them is offered with it. */
export class MobilePush {
  private readonly configuredPlugins: ReadonlySet<string>;

  constructor(private readonly options: MobilePushOptions) {
    this.configuredPlugins = new Set(options.configuredPlugins);
  }

  async pushAlertToAdmins(alert: HubAlert): Promise<void> {
    const { sink, hubTitle } = this.options;
    const { plugin, message, urgent } = alert;
    const problemKey = urgent ? URGENT_PROBLEMS : OTHER_PROBLEMS;
    await sink.send(
      {
        title: hubTitle,
        body: message,
        urgent,
        categoryId: NOTIFICATION_CATEGORIES.hubAlert,
        data: { url: "/system", plugin, alertId: alertId(alert), snoozeAlertId: problemKey },
      },
      ({ userId, role }) => role === "admin" && this.wants(userId, problemKey),
    );
  }

  async pushToEligible(pluginId: string, request: MobilePushRequest): Promise<void> {
    const { sink, permissions } = this.options;
    const { alert, ...message } = request;
    const alertKey = phoneAlertId(pluginId, alert);
    const data = { ...message.data, plugin: pluginId, snoozeAlertId: alertKey };
    await sink.send(
      (recipient) => {
        const categoryId = this.categoryFor(alertKey, recipient);
        return { ...message, data, ...(categoryId ? { categoryId } : {}) };
      },
      (recipient) =>
        permissions.canAccessPlugin(principalOf(recipient), pluginId, "read") &&
        this.wants(recipient.userId, alertKey, message.data.camera),
    );
  }

  /** Whether they have this alert on, and have not snoozed it, or this camera of it. */
  private wants(userId: string, alertKey: string, camera?: string): boolean {
    const { phoneAlerts, alertSnoozes } = this.options;
    return (
      phoneAlerts.isWanted(userId, alertKey) && !alertSnoozes?.isSnoozed(userId, alertKey, camera)
    );
  }

  private categoryFor(alertKey: string, recipient: PushRecipient): string | undefined {
    if (alertKey === "frigate/people") return NOTIFICATION_CATEGORIES.person;
    if (alertKey !== "frigate/doorbell") return undefined;
    return this.canUnlockGate(principalOf(recipient))
      ? NOTIFICATION_CATEGORIES.doorbellWithGate
      : NOTIFICATION_CATEGORIES.doorbell;
  }

  private canUnlockGate(principal: Principal): boolean {
    // Admins are told they control any plugin, even one that this hub does not have.
    return (
      this.configuredPlugins.has(GATE_PLUGIN) &&
      this.options.permissions.canAccessPlugin(principal, GATE_PLUGIN, "control")
    );
  }
}
