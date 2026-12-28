import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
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
  for (const path of ["/silent", "/partial"]) {
    await assert.rejects(client.getJson(path), (err: HTTPException) => err.status === 504);
  }
});
