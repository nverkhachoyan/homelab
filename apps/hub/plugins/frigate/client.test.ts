import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { HTTPException } from "hono/http-exception";
import { FrigateClient } from "./client.js";

test("answers that never start or never finish end in a 504", async (t) => {
  const server = http.createServer((req, res) => {
    if (req.url === "/partial") res.writeHead(200).write("{");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const client = new FrigateClient({ url: `http://127.0.0.1:${port}`, timeoutMs: 40 });
  for (const target of ["/silent", "/partial"]) {
    await assert.rejects(client.getJson(target), (err: HTTPException) => err.status === 504);
  }
});

test("trusts pinned CA:TRUE device certificates via HUB_DEVICE_CERTS_FILE without global fetch trust", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-frigate-ca-"));
  const previous = process.env.HUB_DEVICE_CERTS_FILE;
  t.after(() => {
    if (previous === undefined) delete process.env.HUB_DEVICE_CERTS_FILE;
    else process.env.HUB_DEVICE_CERTS_FILE = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const keyPath = path.join(dir, "frigate.key");
  const certPath = path.join(dir, "frigate.pem");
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
    "/CN=frigate.lan",
    "-addext",
    "basicConstraints=critical,CA:TRUE",
    "-addext",
    "subjectAltName=DNS:frigate.lan",
  ]);

  process.env.HUB_DEVICE_CERTS_FILE = certPath;

  const server = https.createServer(
    { key: fs.readFileSync(keyPath, "utf8"), cert: fs.readFileSync(certPath, "utf8") },
    (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ cameras: { porch: {} } }));
    },
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;

  const client = new FrigateClient({
    url: `https://127.0.0.1:${port}`,
    certificateName: "frigate.lan",
  });
  assert.deepEqual(await client.getJson("/api/config"), { cameras: { porch: {} } });

  // Wrong certificateName is rejected.
  const wrongName = new FrigateClient({
    url: `https://127.0.0.1:${port}`,
    certificateName: "wrong.lan",
  });
  await assert.rejects(
    wrongName.getJson("/api/config"),
    (err: HTTPException) => err.status === 502,
  );

  // Global fetch does NOT trust HUB_DEVICE_CERTS_FILE.
  await assert.rejects(fetch(`https://127.0.0.1:${port}/api/config`));
});
