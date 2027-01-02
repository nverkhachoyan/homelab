import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  createMatterClient,
  isUnreachable,
  type MatterClientOptions,
  type MatterSocket,
  type MatterUpdate,
  retry,
  UnreachableError,
} from "./matter-client.js";

interface SentMessage {
  message_id: string;
  command: string;
  args?: Record<string, unknown>;
}

class FakeSocket implements MatterSocket {
  readonly sent: SentMessage[] = [];
  closed = false;
  private readonly listeners = new Map<string, (event: { data: unknown }) => void>();

  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    this.listeners.set(type, listener);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as SentMessage);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: "open" | "close" | "error"): void {
    this.listeners.get(type)?.({ data: undefined });
  }

  receive(message: unknown): void {
    this.listeners.get("message")?.({ data: JSON.stringify(message) });
  }

  answer(index: number, result: unknown): void {
    this.receive({ message_id: this.sent[index].message_id, result });
  }
}

function setup(options: MatterClientOptions = {}) {
  const sockets: FakeSocket[] = [];
  const updates: MatterUpdate[] = [];
  const client = createMatterClient("ws://matter.test/ws", {
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    reconnectMinMs: 5,
    ...options,
  });
  client.subscribe((update) => updates.push(update));
  const connect = (nodes: unknown[] = []) => {
    const socket = sockets[sockets.length - 1];
    socket.emit("open");
    const listen = socket.sent.findIndex(({ command }) => command === "start_listening");
    socket.answer(listen, nodes);
    return socket;
  };
  return { client, sockets, updates, connect };
}

async function waitFor(predicate: () => boolean, timeoutMs = 500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) return;
    await delay(5);
  }
}

test("subscribes on connecting and passes on the current state of the nodes", (t) => {
  const { client, updates, connect } = setup();
  t.after(() => client.close());
  client.start();
  assert.equal(client.isListening(), false);
  const node = { node_id: 1, available: true, attributes: { "1/6/0": true } };
  const socket = connect([node]);
  assert.equal(socket.sent[0].command, "start_listening");
  assert.equal(client.isListening(), true);
  assert.deepEqual(updates, [{ nodeId: 1, available: true, attributes: { "1/6/0": true } }]);
  client.close();
});

test("passes on pushed events and ignores the server info", (t) => {
  const { client, updates, connect } = setup();
  t.after(() => client.close());
  client.start();
  const socket = connect();
  socket.receive({ schema_version: 11 });
  socket.receive({ event: "attribute_updated", data: [2, "1/8/0", 127] });
  socket.receive({ event: "node_updated", data: { node_id: 3, available: false } });
  assert.deepEqual(updates, [
    { nodeId: 2, available: undefined, attributes: { "1/8/0": 127 } },
    { nodeId: 3, available: false, attributes: undefined },
  ]);
  client.close();
});

test("shares one connection and matches answers to requests", async (t) => {
  const { client, sockets, connect } = setup();
  t.after(() => client.close());
  const first = client.read(1, ["1/6/0"]);
  const second = client.invoke({ nodeId: 2, endpoint: 1, cluster: 6, name: "On" });
  const socket = connect();
  assert.equal(sockets.length, 1);
  const indexOf = (command: string) => socket.sent.findIndex((sent) => sent.command === command);
  socket.answer(indexOf("device_command"), null);
  socket.answer(indexOf("read"), { attributes: { "1/6/0": true } });
  assert.deepEqual(await first, { "1/6/0": true });
  await second;
  assert.equal(new Set(socket.sent.map(({ message_id }) => message_id)).size, 3);
  client.close();
});

test("fails only the request the server rejected", async (t) => {
  const { client, connect } = setup();
  t.after(() => client.close());
  client.start();
  const socket = connect();
  const bad = client.read(1, ["1/6/0"]);
  const good = client.read(2, ["1/6/0"]);
  socket.receive({ message_id: socket.sent[1].message_id, error_code: 5, details: "No such node" });
  socket.answer(2, { attributes: {} });
  await assert.rejects(bad, /No such node/);
  assert.deepEqual(await good, {});
  client.close();
});

test("translates aborted Matter server replies as unreachable and does not retry them", async (t) => {
  const { client, connect } = setup();
  t.after(() => client.close());
  client.start();
  const socket = connect();
  let attempts = 0;
  const reading = retry(() => {
    attempts += 1;
    const promise = client.read(2, ["1/6/0"]);
    const latest = socket.sent[socket.sent.length - 1];
    socket.receive({
      message_id: latest.message_id,
      error_code: 1,
      details: "Operation aborted",
    });
    return promise;
  });
  await assert.rejects(reading, (err) => {
    assert.ok(err instanceof UnreachableError);
    assert.equal(isUnreachable(err), true);
    assert.equal(err.message, "The device is unreachable");
    return true;
  });
  assert.equal(attempts, 1);
});

test("reconnects and subscribes again after losing the connection", async (t) => {
  const { client, sockets, connect } = setup();
  t.after(() => client.close());
  client.start();
  const socket = connect();
  const read = client.read(1, ["1/6/0"]);
  socket.emit("close");
  await assert.rejects(read, /closed the connection/);
  assert.equal(client.isListening(), false);
  await waitFor(() => sockets.length >= 2);
  assert.equal(sockets.length, 2);
  assert.equal(connect().sent[0].command, "start_listening");
  assert.equal(client.isListening(), true);
});

test("gives up on a connection that does not answer", async (t) => {
  const { client, sockets } = setup({ requestTimeoutMs: 5, reconnectMinMs: 1 });
  t.after(() => client.close());
  client.start();
  await waitFor(() => sockets.length > 1 && sockets[0].closed);
  assert.ok(sockets.length > 1 && sockets[0].closed);
});

test("stays closed", async (t) => {
  const { client, sockets, connect } = setup();
  t.after(() => client.close());
  client.start();
  const socket = connect();
  const read = client.read(1, ["1/6/0"]);
  client.close();
  await assert.rejects(read, /closed/);
  assert.deepEqual([socket.closed, client.isListening()], [true, false]);
  socket.emit("close");
  await assert.rejects(client.read(1, ["1/6/0"]), /closed/);
  await delay(20);
  assert.equal(sockets.length, 1);
});

test("cancels a pending reconnect on closing", async (t) => {
  const { client, sockets } = setup();
  t.after(() => client.close());
  client.start();
  sockets[0].emit("error");
  client.close();
  await delay(20);
  assert.equal(sockets.length, 1);
});

test("drops a silently dead connection when the heartbeat goes unanswered", async (t) => {
  const { client, sockets, connect } = setup({
    heartbeatIntervalMs: 10,
    heartbeatTimeoutMs: 10,
    reconnectMinMs: 5,
  });
  t.after(() => client.close());
  client.start();
  assert.equal(client.isConnecting(), true);
  const first = connect();
  assert.deepEqual([client.isConnecting(), client.isListening()], [false, true]);

  await waitFor(() => first.closed && sockets.length > 1);
  assert.ok(first.sent.some(({ command }) => command === "server_info"));
  assert.equal(first.closed, true);
  assert.ok(sockets.length > 1);
});

test("keeps the connection alive when heartbeats are answered", async (t) => {
  const { client, sockets, connect } = setup({
    heartbeatIntervalMs: 10,
    heartbeatTimeoutMs: 50,
  });
  t.after(() => client.close());
  client.start();
  const socket = connect();
  await waitFor(() => socket.sent.some(({ command }) => command === "server_info"));
  const ping = socket.sent.findIndex(({ command }) => command === "server_info");
  assert.ok(ping > 0);
  socket.answer(ping, { schema_version: 11 });
  await delay(25);
  assert.deepEqual([socket.closed, sockets.length, client.isListening()], [false, 1, true]);
});

test("remembers since when the server has been lost", async (t) => {
  let time = 100;
  const { client, sockets, connect } = setup({ now: () => time });
  t.after(() => client.close());
  client.start();
  connect();
  assert.equal(client.getDisconnectedSince(), null);
  sockets[0].emit("close");
  time = 200;
  await waitFor(() => sockets.length >= 2);
  sockets[1].emit("error");
  assert.equal(client.getDisconnectedSince(), 100);
  await waitFor(() => sockets.length >= 3);
  connect();
  assert.equal(client.getDisconnectedSince(), null);
  sockets[sockets.length - 1].emit("close");
  assert.equal(client.getDisconnectedSince(), 200);
  client.close();
  assert.equal(client.getDisconnectedSince(), null);
});
