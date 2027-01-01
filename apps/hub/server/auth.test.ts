import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  checkCookieCsrf,
  createAuthenticator,
  formatSessionCookie,
  HOST_OIDC_TX_COOKIE_NAME,
  HOST_SESSION_COOKIE_NAME,
  hasScope,
  OIDC_TX_COOKIE_NAME,
  oidcTxCookieName,
  SESSION_COOKIE_NAME,
  serverBindHostname,
  sessionCookieName,
} from "./auth.js";
import { validateMobileRedirectUri } from "./auth-routes.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { openTestDb } from "./db/test-db.js";

const apiToken = "secret-token";
const cloudflareAccess = { teamDomain: "team.example.com", audience: "hub-audience" };
const issuer = `https://${cloudflareAccess.teamDomain}`;

const trusted = await generateKeyPair("RS256");
const untrusted = await generateKeyPair("RS256");
const publicJwk = await exportJWK(trusted.publicKey);

function setEnv(t: TestContext, values: { NODE_ENV?: string; DEV_BYPASS_AUTH?: string } = {}) {
  for (const name of ["NODE_ENV", "DEV_BYPASS_AUTH"] as const) {
    const previous = process.env[name];
    const assign = (value: string | undefined) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    assign(values[name]);
    t.after(() => assign(previous));
  }
}

/** Serves the trusted public key in place of Cloudflare, so nothing reaches the network. */
function mockCerts(t: TestContext) {
  const requested: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    requested.push(input instanceof Request ? input.url : String(input));
    return Response.json({
      keys: [{ ...publicJwk, kid: "test-key", use: "sig", alg: "RS256" }],
    });
  });
  return requested;
}

interface TokenOptions {
  key?: typeof trusted.privateKey;
  claims?: Record<string, unknown>;
  iss?: string;
  aud?: string;
  expiresAt?: number;
}

function signToken({
  key = trusted.privateKey,
  claims = { email: "user@example.com" },
  iss = issuer,
  aud = cloudflareAccess.audience,
  expiresAt = Math.floor(Date.now() / 1000) + 300,
}: TokenOptions = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(iss)
    .setAudience(aud)
    .setExpirationTime(expiresAt)
    .sign(key);
}

test("accepts the API token, whatever the case of the header name", async (t) => {
  setEnv(t);
  const authenticate = createAuthenticator({ apiToken });
  for (const name of ["Authorization", "authorization", "AUTHORIZATION"]) {
    assert.deepStrictEqual(await authenticate(new Headers({ [name]: `Bearer ${apiToken}` })), {
      ok: true,
      scopes: ["admin"],
      method: "token",
    });
  }
});

test("rejects a missing or wrong API token", async (t) => {
  setEnv(t);
  const authenticate = createAuthenticator({ apiToken });
  assert.deepEqual(await authenticate(new Headers()), { ok: false });
  const wrong = [
    "Bearer secret-tokeN",
    "Bearer secret",
    `Bearer ${apiToken}-longer`,
    "Bearer ",
    `Basic ${apiToken}`,
    apiToken,
  ];
  for (const authorization of wrong) {
    const result = await authenticate(new Headers({ authorization }));
    assert.deepEqual(result, { ok: false }, authorization);
  }
});

test("accepts a Cloudflare Access JWT and takes the email from its claim", async (t) => {
  setEnv(t);
  const requested = mockCerts(t);
  const authenticate = createAuthenticator({ apiToken, cloudflareAccess });
  const headers = new Headers({
    "Cf-Access-Jwt-Assertion": await signToken(),
    "Cf-Access-Authenticated-User-Email": "header@example.com",
  });
  assert.deepEqual(await authenticate(headers), {
    ok: true,
    email: "user@example.com",
    scopes: ["admin"],
    method: "cloudflare",
  });
  assert.deepEqual(requested, [`${issuer}/cdn-cgi/access/certs`]);
});

test("falls back to the email header when the JWT has no email claim", async (t) => {
  setEnv(t);
  mockCerts(t);
  const authenticate = createAuthenticator({ apiToken, cloudflareAccess });
  const headers = new Headers({ "cf-access-jwt-assertion": await signToken({ claims: {} }) });
  assert.deepEqual(await authenticate(headers), {
    ok: true,
    email: undefined,
    scopes: ["admin"],
    method: "cloudflare",
  });

  headers.set("cf-access-authenticated-user-email", "header@example.com");
  assert.deepEqual(await authenticate(headers), {
    ok: true,
    email: "header@example.com",
    scopes: ["admin"],
    method: "cloudflare",
  });
});

test("rejects JWTs that fail verification", async (t) => {
  setEnv(t);
  mockCerts(t);
  const warn = t.mock.method(console, "warn", () => {});
  const authenticate = createAuthenticator({ apiToken, cloudflareAccess });
  const invalid = {
    "other key": await signToken({ key: untrusted.privateKey }),
    "wrong audience": await signToken({ aud: "other-audience" }),
    "wrong issuer": await signToken({ iss: "https://other.example.com" }),
    expired: await signToken({ expiresAt: Math.floor(Date.now() / 1000) - 60 }),
    malformed: "not-a-jwt",
  };
  for (const [reason, assertion] of Object.entries(invalid)) {
    const headers = new Headers({
      "cf-access-jwt-assertion": assertion,
      "cf-access-authenticated-user-email": "header@example.com",
    });
    assert.deepEqual(await authenticate(headers), { ok: false }, reason);
  }
  assert.equal(warn.mock.callCount(), Object.keys(invalid).length);
  for (const call of warn.mock.calls) {
    assert.match(String(call.arguments[0]), /\[auth\] invalid Cf-Access-Jwt-Assertion:/);
  }
});

test("ignores Access headers when Cloudflare Access is not configured", async (t) => {
  setEnv(t);
  const requested = mockCerts(t);
  const authenticate = createAuthenticator({ apiToken });
  const headers = new Headers({
    "cf-access-jwt-assertion": await signToken(),
    "cf-access-authenticated-user-email": "header@example.com",
  });
  assert.deepEqual(await authenticate(headers), { ok: false });
  assert.deepEqual(requested, []);
});

test("bypasses auth only when asked to outside production", async (t) => {
  const authenticate = createAuthenticator({ apiToken });
  const bypassed = {
    ok: true,
    email: "dev@localhost",
    user: { id: "dev", email: "dev@localhost", name: "Developer", role: "admin" },
    scopes: ["admin"],
    method: "dev",
  };
  const cases = [
    { env: { DEV_BYPASS_AUTH: "true" }, expected: bypassed },
    { env: { DEV_BYPASS_AUTH: "true", NODE_ENV: "development" }, expected: bypassed },
    { env: { DEV_BYPASS_AUTH: "true", NODE_ENV: "production" }, expected: { ok: false } },
    { env: { NODE_ENV: "development" }, expected: { ok: false } },
    { env: { DEV_BYPASS_AUTH: "false", NODE_ENV: "development" }, expected: { ok: false } },
  ];
  for (const { env, expected } of cases) {
    await t.test(JSON.stringify(env), async (t) => {
      setEnv(t, env);
      assert.deepEqual(await authenticate(new Headers()), expected);
    });
  }
});

test("matches named scoped tokens alongside legacy apiToken", async (t) => {
  setEnv(t);
  const authenticate = createAuthenticator({
    apiToken,
    tokens: {
      notify: { token: "notify-tok", scopes: ["notify", "mcp"] },
      reader: { token: "reader-tok", scopes: ["read"] },
    },
  });

  assert.deepEqual(await authenticate(new Headers({ authorization: "Bearer notify-tok" })), {
    ok: true,
    scopes: ["notify", "mcp"],
    method: "token",
  });
  assert.deepEqual(await authenticate(new Headers({ authorization: "Bearer reader-tok" })), {
    ok: true,
    scopes: ["read"],
    method: "token",
  });
  assert.deepEqual(await authenticate(new Headers({ authorization: `Bearer ${apiToken}` })), {
    ok: true,
    scopes: ["admin"],
    method: "token",
  });
  assert.deepEqual(await authenticate(new Headers({ authorization: "Bearer unknown-tok" })), {
    ok: false,
  });
});

test("checks scopes with admin granting full access", () => {
  assert.equal(hasScope(["notify"], "notify"), true);
  assert.equal(hasScope(["notify"], "mcp"), false);
  assert.equal(hasScope(["admin"], "notify"), true);
  assert.equal(hasScope(["admin"], "mcp"), true);
  assert.equal(hasScope(["admin"], "read"), true);
  assert.equal(hasScope(["admin"], "admin"), true);
  assert.equal(hasScope([], "read"), false);
  assert.equal(hasScope(undefined, "read"), false);
});

test("authenticates database cookie and bearer sessions and validates CSRF origins", async (t) => {
  setEnv(t);
  const { db } = await openTestDb(t);
  const store = new PostgresAuthStore(db);
  const member = await store.upsertUserFromOidc({
    sub: "sub-member",
    email: "family@example.com",
    name: "Family",
    role: "member",
  });
  const cookieSession = await store.createSession({
    userId: member.id,
    kind: "cookie",
    ttlMs: 3_600_000,
  });
  const bearerSession = await store.createSession({
    userId: member.id,
    kind: "bearer",
    ttlMs: 3_600_000,
  });

  const authenticate = createAuthenticator({ apiToken }, store);

  const cookieAuth = await authenticate(
    new Headers({ cookie: `${SESSION_COOKIE_NAME}=${cookieSession.token}` }),
  );
  assert.equal(cookieAuth.ok, true);
  assert.equal(cookieAuth.method, "cookie");
  assert.equal(cookieAuth.user?.role, "member");
  assert.deepEqual(cookieAuth.scopes, ["read", "control", "notify"]);

  // Cookie token cannot be presented as Bearer session.
  assert.deepEqual(
    await authenticate(new Headers({ authorization: `Bearer ${cookieSession.token}` })),
    { ok: false },
  );

  const bearerAuth = await authenticate(
    new Headers({ authorization: `Bearer ${bearerSession.token}` }),
  );
  assert.equal(bearerAuth.ok, true);
  assert.equal(bearerAuth.method, "bearer-session");
  assert.equal(bearerAuth.sessionId, bearerSession.sessionId);

  const oidc = { publicUrl: "https://hub.example.com" };
  assert.equal(
    checkCookieCsrf(
      new Request("https://hub.example.com/api/test", {
        method: "POST",
        headers: { origin: "https://hub.example.com" },
      }),
      oidc,
    ),
    true,
  );
  assert.equal(
    checkCookieCsrf(
      new Request("https://hub.example.com/api/test", {
        method: "POST",
        headers: { origin: "https://evil.example.com" },
      }),
      oidc,
    ),
    false,
  );
  assert.equal(
    checkCookieCsrf(
      new Request("https://hub.example.com/api/test", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
      }),
      oidc,
    ),
    true,
  );
  assert.equal(
    checkCookieCsrf(new Request("https://hub.example.com/api/test", { method: "POST" }), oidc),
    false,
  );
  // Spoofed forwarded headers must not bypass CSRF when oidc.publicUrl is configured.
  assert.equal(
    checkCookieCsrf(
      new Request("http://127.0.0.1:8080/api/test", {
        method: "POST",
        headers: {
          origin: "https://evil.example.com",
          "x-forwarded-host": "evil.example.com",
          "x-forwarded-proto": "https",
        },
      }),
      oidc,
    ),
    false,
  );
  assert.equal(
    checkCookieCsrf(
      new Request("http://127.0.0.1:8080/api/test", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:8080" },
      }),
      oidc,
    ),
    false,
  );
});

test("never falls through to Cloudflare Access or dev bypass on invalid Bearer or disabled session cookie", async (t) => {
  mockCerts(t);
  const { db } = await openTestDb(t);
  setEnv(t, { DEV_BYPASS_AUTH: "true", NODE_ENV: "development" });
  const store = new PostgresAuthStore(db);
  const member = await store.upsertUserFromOidc({
    sub: "sub-disabled",
    email: "member@example.com",
    name: "Member",
    role: "member",
  });
  const cookieSession = await store.createSession({
    userId: member.id,
    kind: "cookie",
    ttlMs: 3_600_000,
  });
  const cfAssertion = await signToken({ claims: { email: "admin@example.com" } });
  const authenticate = createAuthenticator({ apiToken, cloudflareAccess }, store);

  // Case-insensitive Bearer scheme matches valid API token.
  assert.equal((await authenticate(new Headers({ authorization: `bearer ${apiToken}` }))).ok, true);

  // Invalid Bearer token must NOT fall through to valid cookie, CF Access, or DEV_BYPASS_AUTH.
  assert.deepEqual(
    await authenticate(
      new Headers({
        authorization: "Bearer wrong-token",
        cookie: `${SESSION_COOKIE_NAME}=${cookieSession.token}`,
        "cf-access-jwt-assertion": cfAssertion,
      }),
    ),
    { ok: false },
  );

  // Disabled user's session cookie must NOT fall through to Cloudflare Access (ADMIN_SCOPES).
  await store.setUserDisabled(member.id, true);
  assert.deepEqual(
    await authenticate(
      new Headers({
        cookie: `${SESSION_COOKIE_NAME}=${cookieSession.token}`,
        "cf-access-jwt-assertion": cfAssertion,
      }),
    ),
    { ok: false },
  );
});

test("validateMobileRedirectUri strictly validates app custom and Expo Go redirect URIs", () => {
  // Valid custom schemes (case-insensitive scheme matching, canonicalized output).
  assert.equal(validateMobileRedirectUri("hub://auth/callback", ["hub"]), "hub://auth/callback");
  assert.equal(validateMobileRedirectUri("HUB://auth/callback", ["hub"]), "hub://auth/callback");
  assert.equal(validateMobileRedirectUri("hub://auth/callback", ["HUB"]), "hub://auth/callback");
  assert.equal(
    validateMobileRedirectUri("myhub://auth/callback", ["myhub"]),
    "myhub://auth/callback",
  );

  // Valid Expo Go schemes when explicitly allowed.
  assert.equal(
    validateMobileRedirectUri("exp://192.168.1.50:8081/--/auth/callback", ["hub", "exp"]),
    "exp://192.168.1.50:8081/--/auth/callback",
  );
  assert.equal(
    validateMobileRedirectUri("EXP://192.168.1.50:8081/--/auth/callback", ["exp"]),
    "exp://192.168.1.50:8081/--/auth/callback",
  );
  assert.equal(
    validateMobileRedirectUri("exp://[::1]:8081/--/auth/callback", ["exp"]),
    "exp://[::1]:8081/--/auth/callback",
  );
  assert.equal(
    validateMobileRedirectUri("exp://localhost/--/auth/callback", ["exp"]),
    "exp://localhost/--/auth/callback",
  );
  assert.equal(
    validateMobileRedirectUri("exps://my-host.exp.direct/--/auth/callback", ["exps"]),
    "exps://my-host.exp.direct/--/auth/callback",
  );

  // Expo Go rejected when exp is not in allowedSchemes.
  assert.equal(
    validateMobileRedirectUri("exp://192.168.1.50:8081/--/auth/callback", ["hub"]),
    undefined,
  );

  // Rejected URIs across missing, overlong, host/port/path/traversal/query/hash/userinfo/control/backslash cases.
  const rejected = [
    undefined,
    "",
    `exp://${"a".repeat(500)}.local/--/auth/callback`,
    "https://hub.example.com/callback",
    "javascript:alert(1)",
    "hub://AUTH/callback",
    "hub://Auth/callback",
    "hub://auth:8080/callback",
    "hub://auth:/callback",
    "hub://evil.com/callback",
    "hub://evil.com/steal?x=1",
    "hub:///callback",
    "hub:auth/callback",
    "hub://auth/other",
    "hub://auth/callback/extra",
    "hub://auth//callback",
    "hub://auth",
    "hub://auth/x/../callback",
    "hub://auth/./callback",
    "hub://auth/x/%2e%2e/callback",
    "hub://auth/callback?x=1",
    "hub://auth/callback?",
    "hub://auth/callback#frag",
    "hub://auth/callback#",
    "hub://user:pass@auth/callback",
    "hub://user@auth/callback",
    "hub://@auth/callback",
    "hub://auth\\callback",
    "hub://auth/callback\\",
    "hub://auth/callback\n",
    "hub://auth/callback\r",
    "hub://auth/callback\t",
    "hub://auth/callback\x00",
    "hub://auth/callback\x7f",
    " hub://auth/callback ",
    "exp:///--/auth/callback",
    "exp://192.168.1.50:8081/other",
    "exp://192.168.1.50:8081/x/../--/auth/callback",
    "exp://192.168.1.50:8081/--/./auth/callback",
    "exp://192.168.1.50:/--/auth/callback",
    "exp://a%2fb/--/auth/callback",
    "exp://user@192.168.1.50:8081/--/auth/callback",
    "exp://192.168.1.50:8081/--/auth/callback?x=1",
    "exp://192.168.1.50:8081/--/auth/callback#frag",
  ];
  for (const uri of rejected) {
    assert.equal(
      validateMobileRedirectUri(uri, ["hub", "exp", "exps"]),
      undefined,
      `expected rejection for ${JSON.stringify(uri)}`,
    );
  }
});

test("uses __Host- cookie prefix on HTTPS origins and plain names on HTTP origins", async (t) => {
  setEnv(t);
  assert.equal(sessionCookieName(true), HOST_SESSION_COOKIE_NAME);
  assert.equal(sessionCookieName(false), SESSION_COOKIE_NAME);
  assert.equal(oidcTxCookieName(true), HOST_OIDC_TX_COOKIE_NAME);
  assert.equal(oidcTxCookieName(false), OIDC_TX_COOKIE_NAME);

  const secureHeader = formatSessionCookie("tok", 3600, true);
  assert.equal(
    secureHeader,
    "__Host-hub_session=tok; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax; Secure",
  );
  assert.doesNotMatch(secureHeader, /Domain=/i);

  const insecureHeader = formatSessionCookie("tok", 3600, false);
  assert.equal(insecureHeader, "hub_session=tok; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax");

  const { db } = await openTestDb(t);
  const store = new PostgresAuthStore(db);
  const member = await store.upsertUserFromOidc({
    sub: "sub-host-cookie",
    name: "Member",
    role: "member",
  });
  const session = await store.createSession({
    userId: member.id,
    kind: "cookie",
    ttlMs: 3_600_000,
  });

  const httpsAuth = createAuthenticator(
    {
      apiToken,
      oidc: {
        issuer: "https://auth.example.com",
        clientId: "hub",
        clientSecret: "secret",
        publicUrl: "https://hub.example.com",
        adminGroup: "admin",
        sessionTtlDays: 60,
        mobileRedirectSchemes: ["hub"],
      },
    },
    store,
  );
  // Plain hub_session cookie (e.g. tossed from a sibling subdomain) is ignored on HTTPS origins.
  assert.deepEqual(
    await httpsAuth(new Headers({ cookie: `${SESSION_COOKIE_NAME}=${session.token}` })),
    { ok: false },
  );
  assert.equal(
    (await httpsAuth(new Headers({ cookie: `${HOST_SESSION_COOKIE_NAME}=${session.token}` }))).ok,
    true,
  );
});

test("serverBindHostname binds to 127.0.0.1 only when DEV_BYPASS_AUTH is enabled outside production", () => {
  assert.equal(serverBindHostname({ DEV_BYPASS_AUTH: "true" }), "127.0.0.1");
  assert.equal(
    serverBindHostname({ DEV_BYPASS_AUTH: "true", NODE_ENV: "development" }),
    "127.0.0.1",
  );
  assert.equal(serverBindHostname({ DEV_BYPASS_AUTH: "true", NODE_ENV: "production" }), undefined);
  assert.equal(
    serverBindHostname({ DEV_BYPASS_AUTH: "false", NODE_ENV: "development" }),
    undefined,
  );
  assert.equal(serverBindHostname({ NODE_ENV: "development" }), undefined);
});
