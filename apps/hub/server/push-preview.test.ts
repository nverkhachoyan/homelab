import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createApp } from "./app.js";
import { parseConfig } from "./config.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { PostgresPushTokenStore } from "./db/push-token-store.js";
import { users } from "./db/schema.js";
import { openTestDb } from "./db/test-db.js";
import { EventBus } from "./events.js";
import { ExpoPushSink, type PushContent } from "./expo-push.js";
import { Notifier } from "./notifier.js";
import { PermissionManager } from "./permissions.js";
import type { PluginParts } from "./plugin.js";
import { PluginHost } from "./plugin-host.js";
import {
  DEFAULT_PUSH_PREVIEW_TTL_MS,
  derivePushPreviewKey,
  type PushPreviewTokenPayload,
  signPushPreviewToken,
} from "./push-preview-token.js";
import type { RateLimitConfig } from "./rate-limit.js";
import { createMemoryStore } from "./store.js";
import type { PushPreviewRef, UserRole } from "./types.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
const KEY = derivePushPreviewKey("preview-test-secret");
const SECRET = "SECRET_TEST_TOKEN_12345";
const URL_PATH = "/api/push-preview/frigate/snapshot";
const OIDC = `
oidc:
  issuer: https://auth.example.com
  clientId: hub-client
  clientSecret: hub-secret
  publicUrl: https://hub.example.com
`;

interface SetupOptions {
  oidc?: boolean;
  /** Leaves the app to derive the key itself. */
  defaultKey?: boolean;
  rateLimit?: RateLimitConfig;
  slowRequestMs?: number;
}

async function setup(
  t: TestContext,
  { oidc = true, defaultKey = false, rateLimit, slowRequestMs }: SetupOptions = {},
) {
  const { hub: config } = parseConfig(
    `apiToken: secret\ndatabase: { url: postgres://unused }\n${oidc ? OIDC : ""}`,
  );
  const { db } = await openTestDb(t);
  const clock = { ms: Date.now() };
  const now = () => clock.ms;
  const authStore = new PostgresAuthStore(db, now);
  const pushTokens = new PostgresPushTokenStore(db, now);

  const refs: PushPreviewRef[] = [];
  const camera = { image: JPEG as Buffer | null, fails: false };
  const plugins: Record<string, PluginParts> = {
    frigate: {
      async pushPreview(ref) {
        refs.push(ref);
        if (camera.fails) throw new Error("camera unplugged");
        return camera.image && { body: camera.image, contentType: "image/jpeg" };
      },
    },
    quiet: {},
  };
  const notifier = new Notifier();
  const host = new PluginHost(
    {
      events: new EventBus(),
      mqtt: null,
      store: () => createMemoryStore(),
      notify: (request) => notifier.send(request),
    },
    async (id) => ({ settings: z.object({}), setup: () => plugins[id] }),
  );
  await host.loadAll({ frigate: {}, quiet: {} });
  const permissions = new PermissionManager(["frigate", "quiet"], []);
  const allow = (level: "none" | "read") =>
    permissions.updateMemberPermissions({
      ...permissions.getMemberPermissions(),
      plugins: { frigate: level, quiet: level },
    });
  allow("read");
  const app = createApp({
    config,
    host,
    notifier,
    authStore,
    pushTokens,
    permissions,
    pushPreviewKey: defaultKey ? undefined : KEY,
    pushPreviewRateLimit: rateLimit,
    now,
    slowRequestMs,
    isMqttConnected: () => null,
    webDir: "/nonexistent",
  });

  const signIn = async (name: string, role: UserRole = "member") => {
    const user = await authStore.upsertUserFromOidc({ sub: name, name, role });
    const session = await authStore.createSession({
      userId: user.id,
      kind: "bearer",
      ttlMs: 60 * 60_000,
    });
    const { snapshotToken } = await pushTokens.upsertToken({
      token: `ExponentPushToken[${name}]`,
      platform: "ios",
      userId: user.id,
      sessionId: session.sessionId,
    });
    return { userId: user.id, session, snapshotToken };
  };
  const sign = (
    userId: string,
    payload: Partial<Omit<PushPreviewTokenPayload, "userId" | "exp">> = {},
    key = KEY,
  ) => signPushPreviewToken({ plugin: "frigate", userId, ...payload }, key, { nowMs: clock.ms });
  const asDevice = (token: string, url = URL_PATH) =>
    app.request(url, { headers: { authorization: `Bearer ${token}` } });
  const byLink = (token: string, url = URL_PATH) => app.request(`${url}?token=${token}`);

  return { app, db, authStore, clock, camera, refs, allow, signIn, sign, asDevice, byLink };
}

async function assertImage(response: Response): Promise<void> {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("content-length"), String(JPEG.length));
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), JPEG);
}

for (const oidc of [true, false]) {
  test(`serves a device and a signed link ${oidc ? "with" : "without"} OIDC`, async (t) => {
    const { refs, signIn, sign, asDevice, byLink } = await setup(t, { oidc });
    const { userId, snapshotToken } = await signIn("alice");

    const query = "?eventId=1.5-abc&camera=porch&label=person";
    await assertImage(await asDevice(snapshotToken, `${URL_PATH}${query}`));
    await assertImage(await byLink(sign(userId, { eventId: "2.5-def", camera: "garage" })));
    await assertImage(await asDevice(snapshotToken));

    assert.deepEqual(refs, [
      { eventId: "1.5-abc", camera: "porch", label: "person" },
      { eventId: "2.5-def", camera: "garage", label: undefined },
      { eventId: undefined, camera: undefined, label: undefined },
    ]);
  });
}

test("derives the key for signed links from the OIDC client secret", async (t) => {
  const { signIn, sign, byLink } = await setup(t, { defaultKey: true });
  const { userId } = await signIn("alice");
  await assertImage(await byLink(sign(userId, {}, derivePushPreviewKey("hub-secret"))));
  assert.equal((await byLink(sign(userId))).status, 401);
});

test("serves the link that an Android push carries", async (t) => {
  const { app, clock, refs, signIn } = await setup(t, { defaultKey: true });
  const { userId } = await signIn("alice");
  let image = "";
  const sink = new ExpoPushSink(
    {
      listActiveRecipients: async () => [
        {
          token: "t",
          userId,
          role: "member",
          groups: [],
          platform: "android",
          capabilities: [],
        },
      ],
      deleteTokens: async () => 0,
    } as unknown as PostgresPushTokenStore,
    {
      publicUrl: "https://hub.example.com",
      pushPreviewKey: derivePushPreviewKey("hub-secret"),
      now: () => clock.ms,
      fetchImpl: async (_input, init) => {
        image = JSON.parse(String(init?.body))[0].richContent.image;
        return Response.json({ data: [{ status: "ok" }] });
      },
    },
  );
  const request: PushContent = {
    title: "Person",
    body: "Porch",
    data: { url: "/frigate", plugin: "frigate" },
    preview: { eventId: "1.5-abc", camera: "porch" },
  };
  await sink.send(request, () => true);

  const { pathname, search } = new URL(image);
  await assertImage(await app.request(`${pathname}${search}`));
  assert.deepEqual(refs, [{ eventId: "1.5-abc", camera: "porch", label: undefined }]);
});

test("refuses signed links when there is no key", async (t) => {
  const { signIn, sign, byLink } = await setup(t, { oidc: false, defaultKey: true });
  const { userId } = await signIn("alice");
  assert.equal((await byLink(sign(userId))).status, 401);
});

test("refuses every other credential", async (t) => {
  const { app, clock, refs, signIn, sign, asDevice, byLink } = await setup(t);
  const { userId, session, snapshotToken } = await signIn("alice", "admin");
  const link = sign(userId);

  const refused = [
    await app.request(URL_PATH),
    await app.request(`${URL_PATH}?token=`),
    await asDevice(session.token),
    await asDevice("secret"),
    await asDevice("not-a-token"),
    await app.request(URL_PATH, { headers: { cookie: `hub_session=${session.token}` } }),
    await byLink(session.token),
    await byLink("secret"),
    await byLink(snapshotToken),
    await byLink(`${link}x`),
    await byLink(sign(userId, {}, derivePushPreviewKey("another secret"))),
    await byLink(sign(userId, { plugin: "quiet" })),
    // A bearer token is what gets checked, even next to a good link.
    await asDevice("not-a-token", `${URL_PATH}?token=${link}`),
  ];
  clock.ms += DEFAULT_PUSH_PREVIEW_TTL_MS;
  refused.push(await byLink(link));

  for (const [index, response] of refused.entries()) {
    assert.equal(response.status, 401, `request ${index}`);
    assert.deepEqual(await response.json(), { error: "unauthorized" });
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(refs.length, 0);
});

test("a signed link shows only what it was signed for", async (t) => {
  const { app, refs, signIn, sign } = await setup(t);
  const { userId } = await signIn("alice");
  const token = sign(userId, { eventId: "mine", camera: "porch" });
  await assertImage(
    await app.request(`${URL_PATH}?token=${token}&eventId=other&camera=bedroom&label=cat`),
  );
  assert.deepEqual(refs, [{ eventId: "mine", camera: "porch", label: undefined }]);
});

test("rejects query values a device should not send", async (t) => {
  const { refs, signIn, asDevice } = await setup(t);
  const { snapshotToken } = await signIn("alice");
  for (const query of [
    "eventId=",
    "camera=",
    "label=",
    `eventId=${"a".repeat(129)}`,
    "camera=a%00b",
    "label=a%0Ab",
  ]) {
    assert.equal((await asDevice(snapshotToken, `${URL_PATH}?${query}`)).status, 400, query);
  }
  assert.equal(refs.length, 0);
  await assertImage(await asDevice(snapshotToken, `${URL_PATH}?eventId=${"a".repeat(128)}`));
});

test("stops serving once a session ends or a user is disabled or deleted", async (t) => {
  const { db, authStore, clock, signIn, sign, asDevice, byLink } = await setup(t);
  const alice = await signIn("alice");
  await authStore.revokeSessionById(alice.session.sessionId, alice.userId);
  assert.equal((await asDevice(alice.snapshotToken)).status, 401);

  const bob = await signIn("bob");
  clock.ms += 2 * 60 * 60_000;
  assert.equal((await asDevice(bob.snapshotToken)).status, 401);

  const carol = await signIn("carol");
  const dave = await signIn("dave");
  const links = [sign(carol.userId), sign(dave.userId)];
  await assertImage(await byLink(links[0]));
  await authStore.setUserDisabled(carol.userId, true);
  await db.delete(users).where(eq(users.id, dave.userId));
  for (const [index, { snapshotToken }] of [carol, dave].entries()) {
    assert.equal((await asDevice(snapshotToken)).status, 401);
    assert.equal((await byLink(links[index])).status, 401);
  }
});

test("applies the user's access as it is at the time of the request", async (t) => {
  const { authStore, refs, allow, signIn, sign, asDevice, byLink } = await setup(t);
  const { userId, snapshotToken } = await signIn("alice");
  const link = sign(userId);
  const statuses = async () => [
    (await asDevice(snapshotToken)).status,
    (await byLink(link)).status,
  ];

  allow("none");
  assert.deepEqual(await statuses(), [403, 403]);
  assert.equal(refs.length, 0);

  await authStore.upsertUserFromOidc({ sub: "alice", name: "alice", role: "admin" });
  assert.deepEqual(await statuses(), [200, 200]);
  await authStore.upsertUserFromOidc({ sub: "alice", name: "alice", role: "member" });
  assert.deepEqual(await statuses(), [403, 403]);
});

test("lets admins see plugins that API tokens are kept out of", async (t) => {
  const { allow, signIn, sign, asDevice, byLink } = await setup(t);
  const { userId, snapshotToken } = await signIn("root", "admin");
  allow("none");
  await assertImage(await asDevice(snapshotToken));
  await assertImage(await byLink(sign(userId)));
});

test("answers 404 when there is no plugin or no picture", async (t) => {
  const { camera, signIn, sign, asDevice, byLink } = await setup(t);
  const { userId, snapshotToken } = await signIn("alice");
  for (const plugin of ["nothing", "quiet"]) {
    const url = `/api/push-preview/${plugin}/snapshot`;
    assert.equal((await asDevice(snapshotToken, url)).status, 404, plugin);
    assert.equal((await byLink(sign(userId, { plugin }), url)).status, 404, plugin);
  }
  camera.image = null;
  assert.equal((await asDevice(snapshotToken)).status, 404);
  assert.equal((await byLink(sign(userId))).status, 404);
});

test("limits how often previews can be asked for", async (t) => {
  const { app, clock } = await setup(t, { rateLimit: { max: 2, windowMs: 60_000 } });
  assert.equal((await app.request(URL_PATH)).status, 401);
  assert.equal((await app.request(URL_PATH)).status, 401);
  const limited = await app.request(URL_PATH);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  clock.ms += 60_000;
  assert.equal((await app.request(URL_PATH)).status, 401);
});

test("no credential ever reaches the log", async (t) => {
  const lines: string[] = [];
  for (const method of ["debug", "log", "warn", "error"] as const) {
    t.mock.method(console, method, (...args: unknown[]) => void lines.push(args.join(" ")));
  }
  const { app, camera, allow, signIn, sign, asDevice, byLink } = await setup(t, {
    slowRequestMs: 0,
    rateLimit: { max: 5, windowMs: 60_000 },
  });
  const { userId, snapshotToken } = await signIn("alice");
  const link = sign(userId);
  const secretUrl = `${URL_PATH}?token=${SECRET}`;
  const statuses: number[] = [];
  const record = async (response: Response | Promise<Response>) =>
    void statuses.push((await response).status);

  await record(app.request(secretUrl));
  await record(asDevice(snapshotToken, `${secretUrl}&eventId=`));
  await record(asDevice(snapshotToken, secretUrl));
  await record(asDevice(snapshotToken, `/api/push-preview/quiet/snapshot?token=${SECRET}`));
  camera.fails = true;
  await record(byLink(link));
  camera.fails = false;
  allow("none");
  await record(asDevice(snapshotToken, secretUrl));
  await record(byLink(link));
  for (let i = 0; i < 2; i += 1) await record(app.request(secretUrl));

  assert.deepEqual(statuses, [401, 400, 200, 404, 500, 403, 403, 401, 401]);
  await record(asDevice(snapshotToken, secretUrl));
  await record(asDevice(snapshotToken, secretUrl));
  assert.equal(statuses.at(-1), 429);

  const output = lines.join("\n");
  for (const status of [200, 400, 401, 403, 404, 429, 500]) {
    assert.match(output, new RegExp(`${URL_PATH.replace("frigate", "\\w+")} -> ${status} `));
  }
  for (const secret of [SECRET, snapshotToken, link, link.split(".")[1]]) {
    assert.equal(output.includes(secret), false);
  }
});
