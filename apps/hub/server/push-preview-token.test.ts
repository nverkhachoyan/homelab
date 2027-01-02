import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { deriveTxSigningKey } from "./auth-routes.js";
import {
  DEFAULT_PUSH_PREVIEW_TTL_MS,
  derivePushPreviewKey,
  signPushPreviewToken,
  verifyPushPreviewToken,
} from "./push-preview-token.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const key = derivePushPreviewKey("super-secret");
const recipient = { plugin: "example", userId: "alice" };

const encode = (text: string) => Buffer.from(text, "utf8").toString("base64url");

/** Signs any body with the real key, to reach the checks behind the signature. */
function forge(body: string): string {
  const encoded = encode(body);
  return `${encoded}.${crypto.createHmac("sha256", key).update(encoded).digest("base64url")}`;
}

test("derivePushPreviewKey derives a deterministic domain-separated HKDF key", () => {
  assert.equal(key.length, 32);
  assert.deepEqual(derivePushPreviewKey("super-secret"), key);
  assert.notDeepEqual(derivePushPreviewKey("other-secret"), key);
  assert.notDeepEqual(deriveTxSigningKey("super-secret"), key);
});

test("push preview tokens round-trip their scope", () => {
  const full = { ...recipient, eventId: "1.5-abc", camera: "porch", label: "person" };
  assert.equal(verifyPushPreviewToken(signPushPreviewToken(full, key), key)?.userId, "alice");
  assert.deepEqual(
    verifyPushPreviewToken(signPushPreviewToken(full, key, { nowMs: NOW }), key, NOW),
    { ...full, exp: NOW + DEFAULT_PUSH_PREVIEW_TTL_MS },
  );

  const bare = signPushPreviewToken({ ...recipient, eventId: undefined, camera: undefined }, key, {
    nowMs: NOW,
    ttlMs: 1_000,
  });
  assert.deepStrictEqual(verifyPushPreviewToken(bare, key, NOW), {
    ...recipient,
    exp: NOW + 1_000,
  });
});

test("push preview tokens expire at exp", () => {
  const token = signPushPreviewToken(recipient, key, { nowMs: NOW });
  const exp = NOW + DEFAULT_PUSH_PREVIEW_TTL_MS;
  assert.equal(verifyPushPreviewToken(token, key, exp - 1)?.userId, "alice");
  assert.equal(verifyPushPreviewToken(token, key, exp), null);
  assert.equal(verifyPushPreviewToken(token, key, exp + 1), null);
});

test("push preview tokens reject tampering, other keys and malformed strings", () => {
  const token = signPushPreviewToken({ ...recipient, eventId: "one" }, key, { nowMs: NOW });
  const [encoded, sig] = token.split(".");
  const body = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  const edited = (changes: object) => `${encode(JSON.stringify({ ...body, ...changes }))}.${sig}`;

  assert.equal(verifyPushPreviewToken(token, derivePushPreviewKey("other-secret"), NOW), null);
  for (const bad of [
    undefined,
    "",
    ".",
    encoded,
    `${encoded}.`,
    `.${sig}`,
    `${token}.extra`,
    `${token}x`,
    edited({ userId: "bob" }),
    edited({ plugin: "another" }),
    edited({ eventId: "two" }),
    edited({ exp: body.exp + 60_000 }),
  ]) {
    assert.equal(verifyPushPreviewToken(bad, key, NOW), null, String(bad));
  }
});

test("push preview tokens are validated strictly even when correctly signed", () => {
  const valid = { ...recipient, exp: NOW + 1_000 };
  assert.deepEqual(verifyPushPreviewToken(forge(JSON.stringify(valid)), key, NOW), valid);
  for (const body of [
    "not json",
    "null",
    "[]",
    JSON.stringify({ ...valid, extra: "field" }),
    JSON.stringify({ ...valid, plugin: "" }),
    JSON.stringify({ ...valid, userId: 5 }),
    JSON.stringify({ ...valid, camera: null }),
    JSON.stringify({ ...valid, exp: String(valid.exp) }),
    JSON.stringify(recipient),
    `{"plugin":"example","userId":"alice","exp":1e999}`,
  ]) {
    assert.equal(verifyPushPreviewToken(forge(body), key, NOW), null, body);
  }
});

test("signPushPreviewToken refuses payloads and lifetimes it could not verify", () => {
  for (const payload of [
    { ...recipient, plugin: "" },
    { ...recipient, userId: "" },
    { ...recipient, eventId: "" },
    { ...recipient, camera: "" },
    { ...recipient, label: "" },
    { ...recipient, extra: "field" },
  ]) {
    assert.throws(() => signPushPreviewToken(payload, key), JSON.stringify(payload));
  }
  for (const ttlMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => signPushPreviewToken(recipient, key, { ttlMs }), RangeError);
  }
});
