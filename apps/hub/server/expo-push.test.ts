import assert from "node:assert/strict";
import { test } from "node:test";
import type { PushRecipient, PushTokenStore } from "./db/push-token-store.js";
import { EXPO_PUSH_TOKEN, ExpoPushSink, MobilePush } from "./expo-push.js";
import { PermissionManager } from "./permissions.js";
import { AlertWatcher } from "./push.js";
import type { HubAlert, MobilePushRequest, UserRole } from "./types.js";

interface SentMessage {
  to: string;
  title: string;
  body: string;
  priority: string;
  data: Record<string, string>;
}

const REQUEST: MobilePushRequest = { title: "Hi", body: "There", data: { url: "/overview" } };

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

function setupRouting({ quiet = false, access = "read" as "none" | "read" | "control" } = {}) {
  const { sink, calls } = setup([recipient("admin", "admin"), recipient("member")]);
  const permissions = new PermissionManager(["frigate"], []);
  permissions.updateMemberPermissions({
    ...permissions.getMemberPermissions(),
    plugins: { frigate: access },
  });
  const mobile = new MobilePush(sink, permissions, () => quiet);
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
    await mobile.pushToEligible("frigate", REQUEST);
    assert.deepEqual(sentTo(), expected, access);
    assert.deepEqual(calls[0].messages[0].data, { url: "/overview", plugin: "frigate" });
  }
});

test("quiet hours hold back everything but urgent pushes", async () => {
  const { mobile, sentTo } = setupRouting({ quiet: true });
  await mobile.pushToEligible("frigate", REQUEST);
  assert.deepEqual(sentTo(), []);
  await mobile.pushToEligible("frigate", { ...REQUEST, urgent: true });
  assert.deepEqual(sentTo(), ["admin", "member"]);
});

test("new alerts reach admins once, however often ntfy has to retry", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { mobile, calls } = setupRouting();
  let alerts: HubAlert[] = [{ plugin: "nut-ups", message: "On battery" }];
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
    { pushToMobile: (alert) => mobile.pushAlertToAdmins(alert, "Hub") },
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
    [["admin", "Hub: nut-ups", "On battery", "high", { url: "/system", plugin: "nut-ups" }]],
  );

  alerts = [];
  await check();
  alerts = [{ plugin: "nut-ups", message: "On battery" }];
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
