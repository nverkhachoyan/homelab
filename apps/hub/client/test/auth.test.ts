import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import {
  base64ToBase64Url,
  bytesToBase64Url,
  describeAuthError,
  normalizeHubUrl,
  parseAuthCallback,
  returnPath,
  tokenForHub,
} from "../lib/auth.ts";

test("hub addresses are trimmed and must be http or https", () => {
  assert.equal(normalizeHubUrl("  https://hub.example.com/ "), "https://hub.example.com");
  assert.equal(normalizeHubUrl("http://192.168.1.5:8080//"), "http://192.168.1.5:8080");
  assert.equal(normalizeHubUrl("https://example.com/hub/"), "https://example.com/hub");
  for (const invalid of [
    "",
    "hub.example.com",
    "ftp://hub.example.com",
    "https://",
    "https://user:pw@hub.example.com",
    "https://hub.example.com?x=1",
  ]) {
    assert.equal(normalizeHubUrl(invalid), null, invalid);
  }
});

test("sign-in callbacks carry a code or an error for any app scheme", () => {
  assert.deepEqual(parseAuthCallback("hub://auth/callback?code=a%2Bb"), {
    code: "a+b",
    authError: null,
  });
  assert.deepEqual(
    parseAuthCallback("exp://192.168.1.50:8081/--/auth/callback?authError=account_disabled#x"),
    { code: null, authError: "account_disabled" },
  );
  assert.deepEqual(parseAuthCallback("hub://auth/callback"), { code: null, authError: null });
});

test("web sign-in returns to the same page without the old error", () => {
  assert.equal(
    returnPath({ pathname: "/devices", search: "?authError=auth_failed&tab=2", hash: "#top" }),
    "/devices?tab=2#top",
  );
  assert.equal(returnPath({ pathname: "/", search: "?authError=x", hash: "" }), "/");
});

test("a saved token is only used for the hub that issued it", () => {
  const saved = JSON.stringify({ hubUrl: "https://a.example.com", token: "t" });
  assert.equal(tokenForHub(saved, "https://a.example.com"), "t");
  assert.equal(tokenForHub(saved, "https://b.example.com"), null);
  assert.equal(tokenForHub("not json", "https://a.example.com"), null);
  assert.equal(tokenForHub(null, "https://a.example.com"), null);
});

test("unknown sign-in errors still name their code", () => {
  assert.match(describeAuthError("account_disabled"), /disabled/);
  assert.equal(describeAuthError("odd"), "Sign-in failed (odd).");
});

test("PKCE base64url helpers match Node crypto SHA-256 S256 encoding", () => {
  const bytes = new Uint8Array(crypto.randomBytes(32));
  const verifier = bytesToBase64Url(bytes);
  assert.equal(verifier, Buffer.from(bytes).toString("base64url"));
  assert.equal(verifier.length, 43);
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);

  const sha256Base64 = crypto.createHash("sha256").update(verifier).digest("base64");
  const challenge = base64ToBase64Url(sha256Base64);
  assert.equal(challenge, crypto.createHash("sha256").update(verifier).digest("base64url"));
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
});
