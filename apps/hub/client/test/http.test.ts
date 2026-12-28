import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ApiError, authHeaders, type Connection, sendRequest } from "../lib/http.ts";

const native: Connection = { baseUrl: "https://hub.test", token: "tok", credentials: "omit" };
const web: Connection = { baseUrl: "", token: null, credentials: "same-origin" };

function mockFetch(t: TestContext, respond: (init: RequestInit) => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(init);
  });
  return calls;
}

test("native requests go to the hub with the token, web requests stay relative", async (t) => {
  const calls = mockFetch(t, async () => Response.json({ ok: true }));
  assert.deepEqual(await sendRequest(native, "POST", "/speak", { body: { a: 1 } }), { ok: true });
  await sendRequest(web, "GET", "/api/status");

  assert.equal(calls[0].url, "https://hub.test/speak");
  assert.equal(calls[0].init.body, '{"a":1}');
  assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer tok");
  assert.equal(calls[1].url, "/api/status");
  assert.equal(new Headers(calls[1].init.headers).get("authorization"), null);
});

test("media gets the token on native and relies on cookies on web", () => {
  assert.deepEqual(authHeaders(native), { Authorization: "Bearer tok" });
  assert.deepEqual(authHeaders(web), {});
});

test("failed responses become an ApiError with the hub's message", async (t) => {
  const responses = [
    Response.json({ error: "unauthorized" }, { status: 401 }),
    new Response("<html>", { status: 502 }),
  ];
  mockFetch(t, async () => responses.shift() as Response);
  await assert.rejects(sendRequest(web, "GET", "/x"), (err: ApiError) => {
    assert.ok(err instanceof ApiError);
    assert.deepEqual([err.message, err.status], ["unauthorized", 401]);
    return true;
  });
  await assert.rejects(sendRequest(web, "GET", "/x"), /Request failed \(HTTP 502\)/);
});

test("a hub that does not answer times out", async (t) => {
  mockFetch(
    t,
    ({ signal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  await assert.rejects(sendRequest(web, "GET", "/x", { timeoutMs: 5 }), /too long to answer/);
});
