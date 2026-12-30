import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import { EXPO_PUSH_TOKEN, ExpoPushSink, MobilePush, type PushContent } from "./expo-push.js";
import { PermissionManager } from "./permissions.js";
import { OTHER_PROBLEMS, PhoneAlerts } from "./phone-alerts.js";
import { AlertWatcher } from "./push.js";
import type { HubAlert, MobilePushRequest, UserRole } from "./types.js";

interface SentMessage {
  to: string;
  title: string;
  body: string;
  priority: string;
  data: Record<string, string>;
}

const REQUEST: PushContent = { title: "Hi", body: "There", data: { url: "/overview" } };

const recipient = (token: string, role: UserRole = "member"): PushRecipient => ({
  token,
  userId: `user-${token}`,
  role,
  platform: "ios",
});

function setup(
  recipients: PushRecipient[],
  reply?: (batch: SentMessage[], call: number) => unknown,
) {
  const calls: Array<{ url: string; init: RequestInit; messages: SentMessage[] }> = [];
  const removed: string[] = [];
  const store = {
    listActiveRecipients: async () => recipients,
    deleteTokens: async (tokens: string[]) => removed.push(...tokens),
  } as unknown as PushTokenStore;
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const messages = JSON.parse(String(init.body)) as SentMessage[];
    calls.push({ url: String(input), init, messages });
    const answer = reply?.(messages, calls.length);
    if (answer instanceof Response) return answer;
    return Response.json(answer ?? { data: messages.map(() => ({ status: "ok", id: "x" })) });
  };
  return { calls, removed, store, fetchImpl, sink: new ExpoPushSink(store, { fetchImpl }) };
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
  t.mock.timers.enable({ apis: ["setTimeout"] });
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
  );
  await sink.send(REQUEST, () => true);
  const warnings = () => warn.mock.calls.map(({ arguments: [line] }) => String(line));
  const wait = async (minutes: number) => {
    t.mock.timers.tick(minutes * 60_000);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { calls, removed, warnings, wait };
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

test("missing receipts are logged", async (t) => {
  const missing = await setupReceipts(t, () => ({ data: { "1": { status: "ok" } } }));
  await missing.wait(15);
  assert.deepEqual(missing.warnings().slice(1), [
    "[expo-push] Expo has no receipt for 1 message(s)",
  ]);
});

test("a failing receipt check does not throw", async (t) => {
  const { warnings, removed, wait } = await setupReceipts(
    t,
    () => new Response("oops", { status: 500 }),
  );
  await wait(15);
  assert.deepEqual(removed, []);
  assert.deepEqual(warnings().slice(1), [
    "[expo-push] checking the receipts failed: Expo returned HTTP 500",
  ]);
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

test("admins cannot miss what somebody has to act on", async () => {
  const phoneAlerts = new PhoneAlerts();
  for (const user of ["user-admin", "user-member"]) {
    phoneAlerts.update(user, { "frigate/people": false });
  }
  const { mobile, calls, sentTo } = setupRouting({ phoneAlerts });
  await mobile.pushToEligible("frigate", push({ adminsAlways: true }));
  assert.deepEqual(sentTo(), ["admin"]);
  assert.equal("adminsAlways" in calls[0].messages[0], false);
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

test("new alerts reach admins once, however often ntfy has to retry", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { mobile, calls } = setupRouting();
  let alerts: HubAlert[] = [{ plugin: "nut-ups", message: "On battery", urgent: true }];
  let ntfyAttempts = 0;
  const watcher = new AlertWatcher(
    () => alerts,
    {
      send: async () => {
        ntfyAttempts += 1;
        if (ntfyAttempts === 1) throw new Error("ntfy is down");
      },
    },
    "Hub",
    { pushToMobile: (alert) => mobile.pushAlertToAdmins(alert) },
  );
  const check = async () => {
    await watcher.check();
    await new Promise((resolve) => setImmediate(resolve));
  };
  for (let round = 0; round < 3; round += 1) await check();
  assert.equal(ntfyAttempts, 2);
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

test("a failing mobile push leaves ntfy alone, and works without ntfy", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const sent: string[] = [];
  const alerts = () => [{ plugin: "media", message: "Down" }];
  const pushToMobile = () => Promise.reject(new Error("expo is down"));
  const watcher = new AlertWatcher(alerts, { send: async () => void sent.push("ntfy") }, "Hub", {
    pushToMobile,
  });
  await watcher.check();
  await watcher.check();
  assert.deepEqual(sent, ["ntfy"]);
  await new AlertWatcher(alerts, undefined, "Hub", { pushToMobile }).check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warn.mock.callCount(), 2);
});
