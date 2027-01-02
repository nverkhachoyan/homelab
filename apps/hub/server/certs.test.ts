import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import {
  clearDeviceCaCache,
  createCertMonitor,
  evaluateCertificates,
  parsePemCertificates,
  resolveDeviceCertsFile,
} from "./certs.js";
import { getLocalJson } from "./local-https.js";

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
  const certs = parsePemCertificates(BUNDLE);

  // 45 days before router.lan expires -> no alerts
  assert.deepEqual(evaluateCertificates(certs, { nowMs: Date.parse("2026-11-20T00:00:00Z") }), []);

  // 15 days before router.lan expires -> warns for router.lan only
  assert.deepEqual(evaluateCertificates(certs, { nowMs: Date.parse("2026-12-27T00:00:00Z") }), [
    "TLS certificate for router.lan expires in 15 days (2027-01-10).",
  ]);

  // 1 day before router.lan expires -> singular "day"
  assert.deepEqual(evaluateCertificates(certs, { nowMs: Date.parse("2027-01-10T10:00:00Z") }), [
    "TLS certificate for router.lan expires in 1 day (2027-01-10).",
  ]);

  // After router.lan expires, backup.lan still valid
  assert.deepEqual(evaluateCertificates(certs, { nowMs: Date.parse("2027-02-01T00:00:00Z") }), [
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

function setCertEnv(
  t: TestContext,
  values: { HUB_DEVICE_CERTS_FILE?: string; NODE_EXTRA_CA_CERTS?: string },
) {
  for (const name of ["HUB_DEVICE_CERTS_FILE", "NODE_EXTRA_CA_CERTS"] as const) {
    const previous = process.env[name];
    const assign = (value: string | undefined) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    assign(values[name]);
    t.after(() => {
      assign(previous);
      clearDeviceCaCache();
    });
  }
  clearDeviceCaCache();
}

function generateSelfSignedCaCert(dir: string, commonName: string) {
  const keyPath = path.join(dir, `${commonName}.key`);
  const certPath = path.join(dir, `${commonName}.pem`);
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:P-256",
    "-nodes",
    "-keyout",
    keyPath,
    "-out",
    certPath,
    "-days",
    "7",
    "-subj",
    `/CN=${commonName}`,
    "-addext",
    "basicConstraints=critical,CA:TRUE",
    "-addext",
    `subjectAltName=DNS:${commonName}`,
  ]);
  return {
    key: fs.readFileSync(keyPath, "utf8"),
    cert: fs.readFileSync(certPath, "utf8"),
    certPath,
  };
}

test("resolves HUB_DEVICE_CERTS_FILE first and falls back to NODE_EXTRA_CA_CERTS only when unset", () => {
  assert.equal(
    resolveDeviceCertsFile({
      HUB_DEVICE_CERTS_FILE: "/etc/hub/device-certs.pem",
      NODE_EXTRA_CA_CERTS: "/etc/hub/legacy.pem",
    }),
    "/etc/hub/device-certs.pem",
  );
  assert.equal(
    resolveDeviceCertsFile({
      HUB_DEVICE_CERTS_FILE: "",
      NODE_EXTRA_CA_CERTS: "/etc/hub/legacy.pem",
    }),
    undefined,
  );
  assert.equal(
    resolveDeviceCertsFile({ NODE_EXTRA_CA_CERTS: "/etc/hub/legacy.pem" }),
    "/etc/hub/legacy.pem",
  );
  assert.equal(resolveDeviceCertsFile({}), undefined);
});

test("createCertMonitor uses HUB_DEVICE_CERTS_FILE before NODE_EXTRA_CA_CERTS", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-certs-env-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const routerFile = path.join(dir, "router.pem");
  const backupFile = path.join(dir, "backup.pem");
  fs.writeFileSync(routerFile, ROUTER_CERT);
  fs.writeFileSync(backupFile, BACKUP_CERT);

  setCertEnv(t, { HUB_DEVICE_CERTS_FILE: routerFile, NODE_EXTRA_CA_CERTS: backupFile });
  const check = createCertMonitor(undefined, { now: () => Date.parse("2027-02-01T00:00:00Z") });
  assert.deepEqual(check(), ["TLS certificate for router.lan expired on 2027-01-10."]);
});

test("scopes HUB_DEVICE_CERTS_FILE CA trust to local-https without trusting it globally", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-scoped-ca-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const device = generateSelfSignedCaCert(dir, "device.lan");
  const untrusted = generateSelfSignedCaCert(dir, "other.lan");
  setCertEnv(t, { HUB_DEVICE_CERTS_FILE: device.certPath });

  const server = https.createServer({ key: device.key, cert: device.cert }, (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const url = new URL(`https://127.0.0.1:${port}/status`);

  // Scoped local-https trusts the CA:TRUE cert in HUB_DEVICE_CERTS_FILE.
  assert.deepEqual(await getLocalJson<{ ok: boolean }>(url, { certificateName: "device.lan" }), {
    ok: true,
  });

  // Wrong servername is still rejected.
  await assert.rejects(getLocalJson(url, { certificateName: "wrong.lan" }));

  // Global https.get and global fetch do NOT trust HUB_DEVICE_CERTS_FILE.
  await assert.rejects(
    new Promise((resolve, reject) => {
      const req = https.get(url, { servername: "device.lan" }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
    }),
  );
  await assert.rejects(fetch(url));

  // Unpinned device certs are still rejected by local-https.
  const untrustedServer = https.createServer(
    { key: untrusted.key, cert: untrusted.cert },
    (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    },
  );
  await once(untrustedServer.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    untrustedServer.closeAllConnections();
    untrustedServer.close();
  });
  const { port: untrustedPort } = untrustedServer.address() as AddressInfo;
  await assert.rejects(
    getLocalJson(new URL(`https://127.0.0.1:${untrustedPort}/status`), {
      certificateName: "other.lan",
    }),
  );
});
