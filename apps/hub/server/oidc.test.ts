import assert from "node:assert/strict";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { deriveTxSigningKey } from "./auth-routes.js";
import { createOidcClient, createPkcePair } from "./oidc.js";

const keypair = await generateKeyPair("RS256");
const publicJwk = await exportJWK(keypair.publicKey);

const oidcConfig = {
  issuer: "https://auth.example.com",
  clientId: "hub-client",
  clientSecret: "super-secret",
  publicUrl: "https://hub.example.com",
  adminGroup: "admin",
  sessionTtlDays: 60,
  mobileRedirectSchemes: ["hub"],
};

function signIdToken(claims: Record<string, unknown>, overrides?: { iss?: string; aud?: string }) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(overrides?.iss ?? oidcConfig.issuer)
    .setAudience(overrides?.aud ?? oidcConfig.clientId)
    .setExpirationTime(Math.floor(Date.now() / 1000) + 300)
    .sign(keypair.privateKey);
}

test("builds authorization URL from OIDC discovery and verifies exchanged ID token", async (t) => {
  const idToken = await signIdToken({
    sub: "user-123",
    email: "nver@example.com",
    name: "Nver",
    nonce: "nonce-abc",
    groups: ["family", "admin"],
  });

  // Mock global fetch too because jose's createRemoteJWKSet uses global fetch.
  const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://auth.example.com/.well-known/openid-configuration") {
      return Response.json({
        issuer: "https://auth.example.com",
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: "https://auth.example.com/api/oidc/token",
        jwks_uri: "https://auth.example.com/.well-known/jwks.json",
      });
    }
    if (url === "https://auth.example.com/.well-known/jwks.json") {
      return Response.json({ keys: [{ ...publicJwk, kid: "k1", use: "sig", alg: "RS256" }] });
    }
    if (url === "https://auth.example.com/api/oidc/token") {
      const form = new URLSearchParams(String(init?.body ?? ""));
      assert.equal(form.get("grant_type"), "authorization_code");
      assert.equal(form.get("code"), "auth-code-1");
      assert.equal(form.get("code_verifier"), "verifier-1");
      assert.equal(form.get("client_id"), "hub-client");
      assert.equal(form.get("client_secret"), "super-secret");
      return Response.json({ id_token: idToken, access_token: "unused" });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  t.mock.method(globalThis, "fetch", mockFetch);

  const client = createOidcClient(oidcConfig, mockFetch as typeof fetch);
  const { codeChallenge } = createPkcePair();
  const authUrl = new URL(
    await client.buildAuthorizationUrl({
      redirectUri: "https://hub.example.com/api/auth/callback",
      state: "state-1",
      nonce: "nonce-abc",
      codeChallenge,
    }),
  );
  assert.equal(authUrl.origin + authUrl.pathname, "https://auth.example.com/authorize");
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authUrl.searchParams.get("scope"), "openid profile email groups");

  const identity = await client.exchangeCode({
    code: "auth-code-1",
    codeVerifier: "verifier-1",
    redirectUri: "https://hub.example.com/api/auth/callback",
    expectedNonce: "nonce-abc",
  });
  assert.deepEqual(identity, {
    sub: "user-123",
    email: "nver@example.com",
    name: "Nver",
    role: "admin",
    groups: ["family", "admin"],
  });
});

test("rejects OIDC ID token with mismatched nonce and maps non-admin group to member", async (t) => {
  const idToken = await signIdToken({
    sub: "family-1",
    email: "mom@example.com",
    preferred_username: "Mom",
    nonce: "expected-nonce",
    groups: ["family"],
  });

  const mockFetch = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/.well-known/openid-configuration")) {
      return Response.json({
        issuer: "https://auth.example.com",
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: "https://auth.example.com/api/oidc/token",
        jwks_uri: "https://auth.example.com/.well-known/jwks.json",
      });
    }
    if (url.endsWith("/.well-known/jwks.json")) {
      return Response.json({ keys: [{ ...publicJwk, kid: "k1", use: "sig", alg: "RS256" }] });
    }
    return Response.json({ id_token: idToken });
  };
  t.mock.method(globalThis, "fetch", mockFetch);

  const client = createOidcClient(oidcConfig, mockFetch as typeof fetch);

  await assert.rejects(
    () =>
      client.exchangeCode({
        code: "c1",
        codeVerifier: "v1",
        redirectUri: "https://hub.example.com/api/auth/callback",
        expectedNonce: "wrong-nonce",
      }),
    /nonce mismatch/,
  );

  const identity = await client.exchangeCode({
    code: "c1",
    codeVerifier: "v1",
    redirectUri: "https://hub.example.com/api/auth/callback",
    expectedNonce: "expected-nonce",
  });
  assert.deepEqual(identity, {
    sub: "family-1",
    email: "mom@example.com",
    name: "Mom",
    role: "member",
    groups: ["family"],
  });
});

test("deriveTxSigningKey derives a deterministic domain-separated HKDF key", () => {
  const keyA = deriveTxSigningKey("super-secret");
  const keyB = deriveTxSigningKey("super-secret");
  const keyOther = deriveTxSigningKey("other-secret");
  assert.equal(keyA.length, 32);
  assert.deepEqual(keyA, keyB);
  assert.notDeepEqual(keyA, keyOther);
  assert.notEqual(keyA.toString("utf8"), "super-secret");
});

test("rejects OIDC discovery documents with mismatched issuer or insecure endpoints", async () => {
  const mismatchClient = createOidcClient(oidcConfig, (async () =>
    Response.json({
      issuer: "https://evil.example.com",
      authorization_endpoint: "https://auth.example.com/authorize",
      token_endpoint: "https://auth.example.com/token",
      jwks_uri: "https://auth.example.com/jwks.json",
    })) as unknown as typeof fetch);

  await assert.rejects(
    () =>
      mismatchClient.buildAuthorizationUrl({
        redirectUri: "https://hub.example.com/api/auth/callback",
        state: "s",
        nonce: "n",
        codeChallenge: "c",
      }),
    /issuer does not match/,
  );

  const insecureClient = createOidcClient(oidcConfig, (async () =>
    Response.json({
      issuer: "https://auth.example.com",
      authorization_endpoint: "http://auth.example.com/authorize",
      token_endpoint: "https://auth.example.com/token",
      jwks_uri: "https://auth.example.com/jwks.json",
    })) as unknown as typeof fetch);

  await assert.rejects(
    () =>
      insecureClient.buildAuthorizationUrl({
        redirectUri: "https://hub.example.com/api/auth/callback",
        state: "s",
        nonce: "n",
        codeChallenge: "c",
      }),
    /disallowed protocol/,
  );
});
