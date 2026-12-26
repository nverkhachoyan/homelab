import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkPemCertificates, createCertMonitor, parsePemCertificates } from "./certs.js";

// Self-signed ECDSA P-256 cert for CN=router.lan, valid until 2027-01-10T22:47:22Z.
const ROUTER_CERT = `-----BEGIN CERTIFICATE-----
MIIBXzCCAQSgAwIBAgIUDxMNJVEWupsqI0QpW6RjWEX5LoowCgYIKoZIzj0EAwIw
FTETMBEGA1UEAwwKcm91dGVyLmxhbjAeFw0yNjEyMjYyMjQ3MjJaFw0yNzAxMTAy
MjQ3MjJaMBUxEzARBgNVBAMMCnJvdXRlci5sYW4wWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAATY4A34OiIasdDt9lqZzr2igLLA5khyhnQQZJT+LIqbWWfZM3I1WU9J
hbNy3ZRyT508m8YDHGRBOL0LZdUv33aiozIwMDAdBgNVHQ4EFgQUvQZFjnQMz+rE
K/bQTLOZLOG2wJ8wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNJADBGAiEA
wjfPCReuqTyUr0UrHfiIfcfr59AwgZtj4W5e7Yoi/uMCIQDZLmF8P+CYtGIucKlo
np6DCcUzRcDXU0VN2w+WZZpSvA==
-----END CERTIFICATE-----`;

// Self-signed ECDSA P-256 cert for O=Homelab, CN=backup.lan, valid until 2027-12-26T22:47:22Z.
const BACKUP_CERT = `-----BEGIN CERTIFICATE-----
MIIBgjCCASigAwIBAgIURpAZKG7mJHNvdxKTEKTba6t9SB8wCgYIKoZIzj0EAwIw
JzEQMA4GA1UECgwHSG9tZWxhYjETMBEGA1UEAwwKYmFja3VwLmxhbjAeFw0yNjEy
MjYyMjQ3MjJaFw0yNzEyMjYyMjQ3MjJaMCcxEDAOBgNVBAoMB0hvbWVsYWIxEzAR
BgNVBAMMCmJhY2t1cC5sYW4wWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAR5lTuJ
LsqRqXCs9p2GrkBkt2DJxiESSWZxNTz23lHXNKGTnLIzOW7+PqjlPF1N2iq0xsEg
ytF3FsPelErNxwrEozIwMDAdBgNVHQ4EFgQUTsQ58UdVDkUeu3ozwi4kOSQ5BnQw
DwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiBPa7XTv627woRisse+
OGxlNfqRqhC/EHVwQpicZk28BwIhANRbXubqXKbnSlFWqGtFLDeMIhFqt8gsVddj
YOhO9+DT
-----END CERTIFICATE-----`;

const BUNDLE = `${ROUTER_CERT}\n${BACKUP_CERT}\n`;

test("parses multi-certificate PEM bundles and extracts CN", () => {
  const certs = parsePemCertificates(BUNDLE);
  assert.deepEqual(
    certs.map((cert) => cert.name),
    ["router.lan", "backup.lan"],
  );
});

test("alerts when certificates are expiring within 30 days or already expired", () => {
  // 45 days before router.lan expires -> no alerts
  assert.deepEqual(checkPemCertificates(BUNDLE, { nowMs: Date.parse("2026-11-20T00:00:00Z") }), []);

  // 15 days before router.lan expires -> warns for router.lan only
  assert.deepEqual(checkPemCertificates(BUNDLE, { nowMs: Date.parse("2026-12-27T00:00:00Z") }), [
    "TLS certificate for router.lan expires in 15 days (2027-01-10).",
  ]);

  // 1 day before router.lan expires -> singular "day"
  assert.deepEqual(checkPemCertificates(BUNDLE, { nowMs: Date.parse("2027-01-10T10:00:00Z") }), [
    "TLS certificate for router.lan expires in 1 day (2027-01-10).",
  ]);

  // After router.lan expires, backup.lan still valid
  assert.deepEqual(checkPemCertificates(BUNDLE, { nowMs: Date.parse("2027-02-01T00:00:00Z") }), [
    "TLS certificate for router.lan expired on 2027-01-10.",
  ]);
});

test("monitors a pinned cert file from disk without re-reading per check", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-certs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const certFile = path.join(dir, "device-certs.pem");
  fs.writeFileSync(certFile, BUNDLE);

  let nowMs = Date.parse("2026-11-20T00:00:00Z");
  const check = createCertMonitor(certFile, { now: () => nowMs });
  assert.deepEqual(check(), []);

  // File removed after startup -> cached cert metadata still evaluated.
  fs.rmSync(certFile);
  nowMs = Date.parse("2027-02-01T00:00:00Z");
  assert.deepEqual(check(), ["TLS certificate for router.lan expired on 2027-01-10."]);
});

test("returns no alerts when NODE_EXTRA_CA_CERTS is unset and alerts when unreadable", (t) => {
  t.mock.method(console, "warn", () => {});
  assert.deepEqual(createCertMonitor(undefined)(), []);
  assert.deepEqual(createCertMonitor("")(), []);
  const alerts = createCertMonitor("/nonexistent/device-certs.pem")();
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /Could not read pinned TLS certificates/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-certs-empty-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const emptyFile = path.join(dir, "empty.pem");
  fs.writeFileSync(emptyFile, "not a certificate");
  const emptyAlerts = createCertMonitor(emptyFile)();
  assert.equal(emptyAlerts.length, 1);
  assert.match(emptyAlerts[0], /no PEM certificates found/);
});
