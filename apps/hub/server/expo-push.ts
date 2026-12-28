import { z } from "zod";
import { scopesForRole } from "./auth.js";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { PermissionManager } from "./permissions.js";
import type { HubAlert, MobilePushRequest } from "./types.js";

export const EXPO_PUSH_TOKEN = /^(?:Exponent|Expo)PushToken\[[^\s\]]+\]$/;

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const MAX_BATCH = 100;
const TIMEOUT_MS = 10_000;
const log = createLogger("expo-push");

const responseSchema = z.object({
  data: z.array(
    z.object({
      status: z.string(),
      message: z.string().optional(),
      details: z.object({ error: z.string().optional() }).nullish(),
    }),
  ),
});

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
    let targets: string[];
    try {
      const recipients = await this.tokens.listActiveRecipients();
      targets = recipients.filter(isEligible).map(({ token }) => token);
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

  private async sendBatch(targets: string[], request: MobilePushRequest): Promise<void> {
    const { accessToken, fetchImpl = fetch } = this.options;
    const { title, body, urgent, data } = request;
    const response = await fetchImpl(SEND_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(
        targets.map((to) => ({
          to,
          title,
          body,
          data,
          sound: "default",
          priority: urgent ? "high" : "default",
          channelId: "default",
        })),
      ),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Expo returned HTTP ${response.status}`);

    const { data: tickets } = responseSchema.parse(await response.json());
    const unregistered: string[] = [];
    // Expo answers with one ticket for each message, in the same order.
    for (const [index, ticket] of tickets.entries()) {
      if (ticket.status === "ok") continue;
      if (ticket.details?.error === "DeviceNotRegistered" && targets[index]) {
        unregistered.push(targets[index]);
      } else {
        log.warn(`Expo rejected a message: ${ticket.details?.error ?? ticket.message}`);
      }
    }
    if (unregistered.length > 0) {
      await this.tokens.deleteTokens(unregistered);
      log.info(`removed ${unregistered.length} unregistered device(s)`);
    }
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
