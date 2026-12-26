import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createAuthenticator, hasScope } from "./auth.js";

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
  });
  assert.deepEqual(requested, [`${issuer}/cdn-cgi/access/certs`]);
});

test("falls back to the email header when the JWT has no email claim", async (t) => {
  setEnv(t);
  mockCerts(t);
  const authenticate = createAuthenticator({ apiToken, cloudflareAccess });
  const headers = new Headers({ "cf-access-jwt-assertion": await signToken({ claims: {} }) });
  assert.deepEqual(await authenticate(headers), { ok: true, email: undefined, scopes: ["admin"] });

  headers.set("cf-access-authenticated-user-email", "header@example.com");
  assert.deepEqual(await authenticate(headers), {
    ok: true,
    email: "header@example.com",
    scopes: ["admin"],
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
    assert.equal(call.arguments[0], "[auth] invalid Cf-Access-Jwt-Assertion:");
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
  const bypassed = { ok: true, email: "dev@localhost", scopes: ["admin"] };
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
  });
  assert.deepEqual(await authenticate(new Headers({ authorization: "Bearer reader-tok" })), {
    ok: true,
    scopes: ["read"],
  });
  assert.deepEqual(await authenticate(new Headers({ authorization: `Bearer ${apiToken}` })), {
    ok: true,
    scopes: ["admin"],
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
