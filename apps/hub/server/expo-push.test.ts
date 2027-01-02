import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { PendingPushTicket, PushTicketStore } from "./db/push-ticket-store.js";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import {
  EXPO_PUSH_TOKEN,
  type ExpoPushOptions,
  ExpoPushSink,
  MobilePush,
  type PushContent,
} from "./expo-push.js";
import { PermissionManager } from "./permissions.js";
import { OTHER_PROBLEMS, PhoneAlerts } from "./phone-alerts.js";
import { AlertWatcher } from "./push.js";
import { derivePushPreviewKey, verifyPushPreviewToken } from "./push-preview-token.js";
import type { HubAlert, MobilePushRequest, UserRole } from "./types.js";

interface SentMessage {
  to: string;
  title: string;
  body: string;
  priority: string;
  data: Record<string, string>;
  mutableContent?: boolean;
  richContent?: { image: string };
  ttl?: number;
}

const REQUEST: PushContent = { title: "Hi", body: "There", data: { url: "/overview" } };

const recipient = (token: string, role: UserRole = "member"): PushRecipient => ({
  token,
  userId: `user-${token}`,
  role,
  platform: "ios",
  capabilities: [],
});

function createMemoryTicketStore(): PushTicketStore & { items: Map<string, PendingPushTicket> } {
  const items = new Map<string, PendingPushTicket>();
  return {
    items,
    async saveTickets(tickets) {
      for (const ticket of tickets) {
        if (!items.has(ticket.ticketId)) items.set(ticket.ticketId, { ...ticket });
      }
    },
    async listDueTickets(now, limit = 300) {
      return [...items.values()]
        .filter((ticket) => ticket.checkAfter.getTime() <= now.getTime())
        .sort((a, b) => a.checkAfter.getTime() - b.checkAfter.getTime())
        .slice(0, limit);
    },
    async rescheduleTickets(ticketIds, checkAfter) {
      let updated = 0;
      for (const id of ticketIds) {
        const ticket = items.get(id);
        if (ticket) {
          ticket.checkAfter = checkAfter;
          updated += 1;
        }
      }
      return updated;
    },
    async deleteTickets(ticketIds) {
      let deleted = 0;
      for (const id of ticketIds) {
        if (items.delete(id)) deleted += 1;
      }
      return deleted;
    },
    async pruneExpired(cutoff) {
      let deleted = 0;
      for (const [id, ticket] of items) {
        if (ticket.sentAt.getTime() <= cutoff.getTime()) {
          items.delete(id);
          deleted += 1;
        }
      }
      return deleted;
    },
  };
}

function setup(
  recipients: PushRecipient[],
  reply?: (batch: SentMessage[], call: number) => unknown,
  options: Pick<
    ExpoPushOptions,
    "now" | "tickets" | "maxSendRetries" | "publicUrl" | "pushPreviewKey"
  > = {},
) {
  const calls: Array<{ url: string; init: RequestInit; messages: SentMessage[] }> = [];
  const removed: string[] = [];
  const store = {
    listActiveRecipients: async () => recipients,
    deleteTokens: async (tokens: string[]) => {
      removed.push(...tokens);
      return tokens.length;
    },
  } as unknown as PushTokenStore;
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const messages = JSON.parse(String(init.body)) as SentMessage[];
    calls.push({ url: String(input), init, messages });
    const answer = reply?.(messages, calls.length);
    if (answer instanceof Response) return answer;
    return Response.json(answer ?? { data: messages.map(() => ({ status: "ok", id: "x" })) });
  };
  return {
    calls,
    removed,
    store,
    fetchImpl,
    sink: new ExpoPushSink(store, {
      fetchImpl,
      retryDelayMs: 0,
      maxSendRetries: 0,
      ...options,
    }),
  };
}

test("only Expo push tokens are recognized", () => {
  assert.match("ExponentPushToken[abc-123]", EXPO_PUSH_TOKEN);
  assert.match("ExpoPushToken[abc]", EXPO_PUSH_TOKEN);
  for (const token of ["abc", "ExpoPushToken[]", "ExpoPushToken[a b]", "ExpoPushToken[a]x"]) {
    assert.doesNotMatch(token, EXPO_PUSH_TOKEN);
  }
});

test("sends batches of at most 100 to eligible devices", async () => {
  const everyone = Array.from({ length: 260 }, (_, index) => recipient(`t${index}`));
  const { sink, calls } = setup(everyone);
  await sink.send({ ...REQUEST, urgent: true }, ({ token }) => token !== "t0");
  assert.deepEqual(
    calls.map(({ messages }) => messages.length),
    [100, 100, 59],
  );
  const sent = calls.flatMap(({ messages }) => messages);
  assert.equal(new Set(sent.map(({ to }) => to)).size, 259);
  assert.equal(calls[0].url, "https://exp.host/--/api/v2/push/send");
  assert.equal(new Headers(calls[0].init.headers).has("authorization"), false);
  assert.equal(sent[0].to, "t1");
  assert.equal(sent[0].priority, "high");
  assert.deepEqual(sent[0].data, { url: "/overview" });
});

test("contacts Expo only for eligible devices, with the access token if there is one", async () => {
  const { sink, store, fetchImpl, calls } = setup([recipient("a")]);
  await sink.send(REQUEST, () => false);
  assert.equal(calls.length, 0);
  await new ExpoPushSink(store, { fetchImpl, accessToken: "secret" }).send(REQUEST, () => true);
  assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer secret");
  assert.equal(calls[0].messages[0].priority, "default");
});

test("forgets only the devices Expo no longer knows", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { sink, removed } = setup(
    ["a", "b", "c"].map((token) => recipient(token)),
    () => ({
      data: [
        { status: "ok", id: "1" },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        { status: "error", message: "slow down", details: { error: "MessageRateExceeded" } },
      ],
    }),
  );
  await sink.send(REQUEST, () => true);
  assert.deepEqual(removed, ["b"]);
});

async function setupReceipts(t: TestContext, receipts: () => unknown) {
  let nowMs = Date.parse("2026-12-30T12:00:00Z");
  const tickets = createMemoryTicketStore();
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", () => {});
  const { sink, calls, removed } = setup(
    [recipient("a"), recipient("b"), recipient("c")],
    (_, call) =>
      call === 1
        ? {
            data: [
              { status: "ok", id: "1" },
              { status: "error", details: { error: "InvalidCredentials" } },
              { status: "ok", id: "3" },
            ],
          }
        : receipts(),
    { now: () => nowMs, tickets },
  );
  await sink.send(REQUEST, () => true);
  const warnings = () =>
    warn.mock.calls.map(({ arguments: [line] }) => String(line).replace(/^\S+\s+WARN\s+/, ""));
  const wait = async (minutes: number) => {
    nowMs += minutes * 60_000;
    await sink.processDueReceipts();
  };
  return { sink, tickets, calls, removed, warnings, wait };
}

test("asks once for the receipts of accepted messages, 15 minutes later", async (t) => {
  const { calls, warnings, wait } = await setupReceipts(t, () => ({
    data: { "1": { status: "ok" }, "3": { status: "ok" } },
  }));
  assert.deepEqual(warnings(), ["[expo-push] Expo rejected a message (ios): InvalidCredentials"]);
  await wait(14);
  assert.equal(calls.length, 1);
  await wait(1);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://exp.host/--/api/v2/push/getReceipts");
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { ids: ["1", "3"] });
  await wait(60);
  assert.equal(calls.length, 2);
  assert.equal(warnings().length, 1);
});

test("receipts reveal failed deliveries and devices that are gone", async (t) => {
  const { removed, warnings, wait } = await setupReceipts(t, () => ({
    data: {
      "1": { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
      "3": { status: "error", message: "too big", details: { error: "MessageTooBig" } },
    },
  }));
  await wait(15);
  assert.deepEqual(removed, ["a"]);
  assert.deepEqual(warnings().slice(1), [
    "[expo-push] a message was not delivered (ios): MessageTooBig",
  ]);
});

test("missing receipts are rescheduled silently and warned once when expired", async (t) => {
  const missing = await setupReceipts(t, () => ({ data: { "1": { status: "ok" } } }));
  await missing.wait(15);
  // Missing receipt for "3" is pushed 30 minutes forward rather than warning every poll.
  assert.deepEqual(missing.warnings().slice(1), []);
  assert.deepEqual([...missing.tickets.items.keys()], ["3"]);
  // Not polled again 10 minutes later because check_after was pushed forward.
  await missing.wait(10);
  assert.equal(missing.calls.length, 2);
  // After 24h, the unanswered ticket expires with a single warning.
  await missing.wait(24 * 60);
  assert.equal(missing.tickets.items.size, 0);
  assert.deepEqual(missing.warnings().slice(1), [
    "[expo-push] expired 1 Expo push ticket(s) with no receipt",
  ]);
});

test("a failing receipt check keeps tickets for retry and surfaces error", async (t) => {
  const { sink, tickets, removed, wait } = await setupReceipts(
    t,
    () => new Response("oops", { status: 500 }),
  );
  await assert.rejects(() => wait(15), /Expo returned HTTP 500/);
  assert.deepEqual(removed, []);
  assert.equal(tickets.items.size, 2);
  // Safe when called via periodic poller too.
  await sink.stop();
});

test("a failing batch neither throws nor stops the next one", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const everyone = Array.from({ length: 350 }, (_, index) => recipient(`t${index}`));
  const { sink, calls } = setup(everyone, (_batch, call) => {
    if (call === 1) throw new Error("network down");
    if (call === 2) return new Response("oops", { status: 500 });
    if (call === 3) return { errors: [{ code: "INVALID" }] };
    return undefined;
  });
  await sink.send(REQUEST, () => true);
  assert.equal(calls.length, 4);
  assert.equal(warn.mock.callCount(), 3);

  const broken = { listActiveRecipients: () => Promise.reject(new Error("no database")) };
  await new ExpoPushSink(broken as unknown as PushTokenStore).send(REQUEST, () => true);
  assert.equal(warn.mock.callCount(), 4);
});

const push = (changes: Partial<MobilePushRequest> = {}) => ({
  ...REQUEST,
  alert: "people",
  ...changes,
});

function setupRouting({
  access = "read",
  phoneAlerts = new PhoneAlerts(),
}: {
  access?: "none" | "read" | "control";
  phoneAlerts?: PhoneAlerts;
} = {}) {
  const { sink, calls } = setup([recipient("admin", "admin"), recipient("member")]);
  const permissions = new PermissionManager(["frigate"], []);
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: access },
  });
  const mobile = new MobilePush({ sink, permissions, phoneAlerts, hubTitle: "Hub" });
  const sentTo = () => calls.flatMap(({ messages }) => messages.map(({ to }) => to));
  return { mobile, calls, sentTo };
}

test("plugin pushes reach only users who may view the plugin", async () => {
  for (const [access, expected] of [
    ["none", ["admin"]],
    ["read", ["admin", "member"]],
    ["control", ["admin", "member"]],
  ] as const) {
    const { mobile, calls, sentTo } = setupRouting({ access });
    await mobile.pushToEligible("frigate", push());
    assert.deepEqual(sentTo(), expected, access);
    const [message] = calls[0].messages;
    assert.deepEqual(message.data, { url: "/overview", plugin: "frigate" });
    assert.equal("alert" in message, false);
  }
});

test("each person's own choices decide what reaches their phone", async () => {
  const phoneAlerts = new PhoneAlerts();
  phoneAlerts.update("user-admin", { "frigate/people": false });
  const { mobile, sentTo } = setupRouting({ phoneAlerts });
  await mobile.pushToEligible("frigate", push());
  assert.deepEqual(sentTo(), ["member"]);
});

test("admins choose separately whether to hear of urgent problems and of others", async () => {
  const phoneAlerts = new PhoneAlerts();
  phoneAlerts.update("user-admin", { [OTHER_PROBLEMS]: false });
  const { mobile, calls } = setupRouting({ phoneAlerts });
  await mobile.pushAlertToAdmins({ plugin: "proxmox-backup", message: "The backup is late." });
  await mobile.pushAlertToAdmins({ plugin: "nut-ups", message: "On battery.", urgent: true });
  assert.deepEqual(
    calls.flatMap(({ messages }) => messages.map(({ to, body, priority }) => [to, body, priority])),
    [["admin", "On battery.", "high"]],
  );
});

test("new alerts reach admins once per occurrence", async () => {
  const { mobile, calls } = setupRouting();
  let alerts: HubAlert[] = [{ plugin: "nut-ups", message: "On battery", urgent: true }];
  const watcher = new AlertWatcher(() => alerts, {
    pushToMobile: (alert) => mobile.pushAlertToAdmins(alert),
  });
  const check = async () => {
    await watcher.check();
    await new Promise((resolve) => setImmediate(resolve));
  };
  for (let round = 0; round < 3; round += 1) await check();
  assert.equal(calls.length, 1);
  assert.deepEqual(
    calls[0].messages.map(({ to, title, body, priority, data }) => [
      to,
      title,
      body,
      priority,
      data,
    ]),
    [["admin", "Hub", "On battery", "high", { url: "/system", plugin: "nut-ups" }]],
  );

  alerts = [];
  await check();
  alerts = [{ plugin: "nut-ups", message: "On battery", urgent: true }];
  await check();
  assert.equal(calls.length, 2);
});

test("a failing mobile push logs a warning without breaking alert transitions", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const transitions: string[] = [];
  const alerts = () => [{ plugin: "media", message: "Down" }];
  const watcher = new AlertWatcher(alerts, {
    pushToMobile: () => Promise.reject(new Error("expo is down")),
    onTransition: ({ kind, alert }) => void transitions.push(`${kind}:${alert.message}`),
  });
  await watcher.check();
  await watcher.check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(transitions, ["raised:Down"]);
  assert.equal(warn.mock.callCount(), 1);
});

test("retries transient Expo 5xx and 429 send failures without retrying 400 errors", async (t) => {
  t.mock.method(console, "warn", () => {});
  let transientAttempts = 0;
  const { sink } = setup(
    [recipient("a")],
    () => {
      transientAttempts += 1;
      if (transientAttempts === 1) return new Response("busy", { status: 429 });
      if (transientAttempts === 2) return new Response("err", { status: 503 });
      return { data: [{ status: "ok", id: "recovered" }] };
    },
    { maxSendRetries: 2 },
  );
  await sink.send(REQUEST, () => true);
  assert.equal(transientAttempts, 3);

  let badReqAttempts = 0;
  const badReq = setup(
    [recipient("a")],
    () => {
      badReqAttempts += 1;
      return Response.json({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS" }] }, { status: 400 });
    },
    { maxSendRetries: 2 },
  );
  await badReq.sink.send(REQUEST, () => true);
  assert.equal(badReqAttempts, 1);

  // Malformed JSON on a 200 response must not be retried (would risk duplicate pushes).
  let malformedAttempts = 0;
  const malformed = setup(
    [recipient("a")],
    () => {
      malformedAttempts += 1;
      return new Response("not-json", { status: 200 });
    },
    { maxSendRetries: 2 },
  );
  await malformed.sink.send(REQUEST, () => true);
  assert.equal(malformedAttempts, 1);
});

const NOW = Date.parse("2026-12-30T12:00:00Z");
const PREVIEW_KEY = derivePushPreviewKey("hub-secret");
const PREVIEW = { eventId: "1.5-abc", camera: "porch", label: "person" };
const LINKS = {
  publicUrl: "https://hub.example.com",
  pushPreviewKey: PREVIEW_KEY,
  now: () => NOW,
};

async function sendFrigateAlert(
  links: Pick<ExpoPushOptions, "publicUrl" | "pushPreviewKey" | "now">,
  changes: Partial<MobilePushRequest> = {},
) {
  const everyone: PushRecipient[] = (["ios", "android"] as const).flatMap((platform) =>
    ["alice", "bob"].map((name) => ({
      token: `${platform}-${name}`,
      userId: `user-${name}`,
      role: "member" as const,
      platform,
      capabilities: [],
    })),
  );
  const { sink, calls } = setup(everyone, undefined, links);
  const permissions = new PermissionManager(["frigate"], []);
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: "read" },
  });
  const mobile = new MobilePush({
    sink,
    permissions,
    phoneAlerts: new PhoneAlerts(),
    hubTitle: "Hub",
  });
  await mobile.pushToEligible(
    "frigate",
    push({ data: { url: "/frigate", ...PREVIEW }, preview: PREVIEW, ...changes }),
  );
  const sent = calls.flatMap(({ messages }) => messages);
  assert.equal(sent.length, 4);
  return {
    ios: sent.filter(({ to }) => to.startsWith("ios-")),
    android: sent.filter(({ to }) => to.startsWith("android-")),
  };
}

const PLAIN_FIELDS = ["body", "channelId", "data", "priority", "sound", "title", "to"];
const keys = (message: SentMessage) => Object.keys(message).sort();

test("a preview push lets iOS fetch the image itself, with no link in its message", async () => {
  const { ios } = await sendFrigateAlert(LINKS);
  for (const message of ios) {
    assert.deepEqual(keys(message), [...PLAIN_FIELDS, "mutableContent"].sort());
    assert.equal(message.mutableContent, true);
    assert.deepEqual(message.data, { url: "/frigate", ...PREVIEW, plugin: "frigate" });
    assert.doesNotMatch(JSON.stringify(message), /https?:\/\//);
  }
});

test("a preview push gives each Android recipient a link of their own", async () => {
  const { android } = await sendFrigateAlert(LINKS);
  const tokens = android.map((message) => {
    assert.deepEqual(keys(message), [...PLAIN_FIELDS, "richContent", "ttl"].sort());
    assert.equal(message.ttl, 600);
    assert.deepEqual(message.data, { url: "/frigate", ...PREVIEW, plugin: "frigate" });
    const url = new URL(message.richContent?.image ?? "");
    assert.equal(url.origin, "https://hub.example.com");
    assert.equal(url.pathname, "/api/push-preview/frigate/snapshot");
    const token = url.searchParams.get("token") ?? "";
    assert.deepEqual(verifyPushPreviewToken(token, PREVIEW_KEY, NOW), {
      plugin: "frigate",
      userId: message.to.replace("android-", "user-"),
      ...PREVIEW,
      exp: NOW + 600_000,
    });
    return token;
  });
  assert.equal(new Set(tokens).size, 2);
});

test("preview links keep the path of the hub's address, with single slashes", async () => {
  for (const [publicUrl, prefix] of [
    ["https://hub.example.com/", "https://hub.example.com/api/"],
    ["https://example.com/hub", "https://example.com/hub/api/"],
    ["http://example.com/hub/", "http://example.com/hub/api/"],
  ]) {
    const { android } = await sendFrigateAlert({ ...LINKS, publicUrl });
    const image = android[0].richContent?.image ?? "";
    assert.ok(image.startsWith(`${prefix}push-preview/frigate/snapshot?token=`), publicUrl);
  }
});

test("without a usable address or key, Android pushes are text only", async () => {
  for (const links of [
    {},
    { publicUrl: LINKS.publicUrl },
    { pushPreviewKey: PREVIEW_KEY },
    { ...LINKS, publicUrl: "/hub" },
    { ...LINKS, publicUrl: "hub.example.com" },
    { ...LINKS, publicUrl: "ftp://hub.example.com" },
  ]) {
    const { ios, android } = await sendFrigateAlert(links);
    for (const message of android) assert.deepEqual(keys(message), PLAIN_FIELDS);
    for (const message of ios) assert.equal(message.mutableContent, true);
  }
});

test("a preview that cannot be signed still goes out as text", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { ios, android } = await sendFrigateAlert(LINKS, { preview: { eventId: "" } });
  for (const message of android) assert.deepEqual(keys(message), PLAIN_FIELDS);
  for (const message of ios) assert.equal(message.mutableContent, true);
  assert.equal(warn.mock.callCount(), 2);
});

test("pushes without a preview are the same on both platforms", async () => {
  const plugin = await sendFrigateAlert(LINKS, { preview: undefined });
  for (const message of [...plugin.ios, ...plugin.android]) {
    assert.deepEqual(keys(message), PLAIN_FIELDS);
  }

  const { sink, calls } = setup(
    [recipient("a", "admin"), { ...recipient("b", "admin"), platform: "android" }],
    undefined,
    LINKS,
  );
  const mobile = new MobilePush({
    sink,
    permissions: new PermissionManager([], []),
    phoneAlerts: new PhoneAlerts(),
    hubTitle: "Hub",
  });
  await mobile.pushAlertToAdmins({ plugin: "nut-ups", message: "On battery.", urgent: true });
  assert.equal(calls[0].messages.length, 2);
  for (const message of calls[0].messages) assert.deepEqual(keys(message), PLAIN_FIELDS);
});
