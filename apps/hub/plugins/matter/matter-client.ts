import { errorMessage, type Logger } from "../../server/sdk.js";

const REQUEST_TIMEOUT_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 60_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const ATTEMPTS = 3;
/** How long something may be unreachable before it is worth an alert. */
export const OFFLINE_GRACE_MS = 5 * 60_000;

interface ServerMessage {
  message_id?: string;
  result?: unknown;
  error_code?: number;
  details?: string;
  event?: string;
  data?: unknown;
}

interface PendingRequest {
  message: string;
  timer: NodeJS.Timeout;
  resolve(result: unknown): void;
  reject(err: Error): void;
}

interface NodeData {
  node_id: number;
  available?: boolean;
  attributes?: Record<string, unknown>;
}

export interface MatterCommand {
  nodeId: number;
  endpoint: number;
  cluster: number;
  name: string;
  payload?: Record<string, unknown>;
}

/** What the server reports about a node, on subscribing and whenever something changes. */
export interface MatterUpdate {
  nodeId: number;
  available?: boolean;
  /** Only the reported attributes, by path. */
  attributes?: Record<string, unknown>;
}

export type MatterListener = (update: MatterUpdate) => void;

export interface MatterClient {
  /** Reads attributes by path, `endpoint/cluster/attribute`. */
  read(nodeId: number, paths: string[]): Promise<Record<string, unknown>>;
  invoke(command: MatterCommand): Promise<void>;
  /** True while the server pushes changes. */
  isListening?(): boolean;
  /** When the server was lost, or null while there is nothing to report. */
  getDisconnectedSince?(): number | null;
  subscribe?(listener: MatterListener): () => void;
  close?(): void;
}

export interface LiveMatterClient extends Required<MatterClient> {
  /** Connects without waiting for the first request. */
  start(): void;
  /** True while opening the socket or waiting for the initial `start_listening` snapshot. */
  isConnecting(): boolean;
}

/** The part of a WebSocket the client uses. */
export interface MatterSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "close" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

export interface MatterClientOptions {
  createSocket?: (url: string) => MatterSocket;
  log?: Logger;
  requestTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  reconnectMinMs?: number;
  reconnectMaxMs?: number;
  now?: () => number;
}

export function toNumber(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

/** The Matter server already knows the device is offline and aborted the request immediately. */
export class UnreachableError extends Error {
  constructor(message = "The device is unreachable") {
    super(message);
    this.name = "UnreachableError";
  }
}

export function isUnreachable(err: unknown): boolean {
  return err instanceof UnreachableError;
}

/** Messages can get lost on a weak link, so try a few times. */
export async function retry<T>(task: () => Promise<T>, isWanted = () => true): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task();
    } catch (err) {
      if (attempt === ATTEMPTS || isUnreachable(err) || !isWanted()) throw err;
    }
  }
}

/** The server refuses commands to a part of a device it has not loaded yet. */
export function isUnknownEndpoint(err: unknown): boolean {
  return /endpoint \d+ does not exist/i.test(errorMessage(err));
}

/** Talks to the Open Home Foundation Matter Server over one connection, reconnecting as needed. */
export function createMatterClient(
  url: string,
  options: MatterClientOptions = {},
): LiveMatterClient {
  const {
    createSocket = (address: string): MatterSocket => new WebSocket(address),
    log,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    reconnectMinMs = RECONNECT_MIN_MS,
    reconnectMaxMs = RECONNECT_MAX_MS,
    now = Date.now,
  } = options;
  const pending = new Map<string, PendingRequest>();
  const listeners = new Set<MatterListener>();
  let socket: MatterSocket | undefined;
  let isOpen = false;
  let connecting = false;
  let listening = false;
  let closed = false;
  let lastId = 0;
  let failures = 0;
  let disconnectedSince: number | null = null;
  let reconnectTimer: NodeJS.Timeout | undefined;
  let handshakeTimer: NodeJS.Timeout | undefined;
  let heartbeatTimer: NodeJS.Timeout | undefined;

  const emit = ({ node_id, available, attributes }: NodeData) => {
    for (const listener of listeners) {
      try {
        listener({ nodeId: node_id, available, attributes });
      } catch (err) {
        log?.error(`handling an update for node ${node_id} failed: ${errorMessage(err)}`);
      }
    }
  };

  const take = (id: string) => {
    const entry = pending.get(id);
    pending.delete(id);
    clearTimeout(entry?.timer);
    return entry;
  };

  /** Gives up on the current connection and everything waiting for it. */
  const disconnect = (reason: string) => {
    const previous = socket;
    socket = undefined;
    isOpen = false;
    connecting = false;
    listening = false;
    clearTimeout(handshakeTimer);
    clearTimeout(heartbeatTimer);
    previous?.close();
    for (const id of [...pending.keys()]) take(id)?.reject(new Error(reason));
  };

  const fail = (reason: string) => {
    if (failures === 0) log?.warn(reason);
    disconnectedSince ??= now();
    disconnect(reason);
    clearTimeout(reconnectTimer);
    const wait = Math.min(reconnectMinMs * 2 ** failures, reconnectMaxMs);
    failures += 1;
    reconnectTimer = setTimeout(connect, wait);
  };

  const enqueue = (
    command: string,
    args: Record<string, unknown> | undefined,
    resolve: PendingRequest["resolve"],
    reject: PendingRequest["reject"],
    timeoutMs = requestTimeoutMs,
  ) => {
    lastId += 1;
    const id = String(lastId);
    const message = JSON.stringify({ message_id: id, command, args });
    const timer = setTimeout(
      () => take(id)?.reject(new Error("The device did not answer in time")),
      timeoutMs,
    );
    pending.set(id, { message, timer, resolve, reject });
    if (isOpen) socket?.send(message);
  };

  const scheduleHeartbeat = () => {
    clearTimeout(heartbeatTimer);
    if (!listening || closed) return;
    const current = socket;
    heartbeatTimer = setTimeout(() => {
      if (socket !== current || !listening) return;
      enqueue(
        "server_info",
        undefined,
        () => {
          if (socket === current) scheduleHeartbeat();
        },
        () => {
          if (socket === current) fail("The Matter server stopped answering");
        },
        heartbeatTimeoutMs,
      );
    }, heartbeatIntervalMs);
  };

  const listen = () =>
    enqueue(
      "start_listening",
      undefined,
      // Handled right away, so that no later event is overwritten by this older snapshot.
      (nodes) => {
        clearTimeout(handshakeTimer);
        connecting = false;
        listening = true;
        failures = 0;
        disconnectedSince = null;
        log?.info("listening to the Matter server");
        scheduleHeartbeat();
        for (const node of nodes as NodeData[]) emit(node);
      },
      (err) => {
        // Every other reason for a rejection has already dropped the connection.
        if (socket) fail(`Subscribing to the Matter server failed: ${err.message}`);
      },
    );

  const receive = (data: unknown) => {
    let message: ServerMessage;
    try {
      message = JSON.parse(String(data)) as ServerMessage;
    } catch {
      log?.warn("the Matter server sent a message that is not JSON");
      return;
    }
    if (message.event === "attribute_updated") {
      const [nodeId, path, value] = message.data as [number, string, unknown];
      emit({ node_id: nodeId, attributes: { [path]: value } });
    } else if (message.event === "node_updated" || message.event === "node_added") {
      emit(message.data as NodeData);
    } else if (message.message_id !== undefined) {
      const entry = take(message.message_id);
      if (message.error_code === undefined) entry?.resolve(message.result);
      else if (message.details && /^operation aborted$/i.test(message.details.trim())) {
        entry?.reject(new UnreachableError());
      } else {
        entry?.reject(new Error(message.details || `Matter error ${message.error_code}`));
      }
    }
  };

  function connect(): void {
    clearTimeout(reconnectTimer);
    let current: MatterSocket;
    try {
      current = createSocket(url);
    } catch (err) {
      fail(`Could not reach the Matter server: ${errorMessage(err)}`);
      return;
    }
    socket = current;
    connecting = true;
    handshakeTimer = setTimeout(
      () => fail("The Matter server did not answer in time"),
      requestTimeoutMs,
    );
    // A socket that has been given up on may still report events.
    current.addEventListener("open", () => {
      if (socket !== current) return;
      const queued = [...pending.values()];
      isOpen = true;
      listen();
      for (const { message } of queued) current.send(message);
    });
    current.addEventListener("error", () => {
      if (socket === current) fail("Could not reach the Matter server");
    });
    current.addEventListener("close", () => {
      if (socket === current) fail("The Matter server closed the connection");
    });
    current.addEventListener("message", ({ data }) => {
      if (socket === current) receive(data);
    });
  }

  const start = () => {
    if (!closed && !socket) connect();
  };

  const request = (command: string, args: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed) {
        reject(new Error("The Matter client is closed"));
        return;
      }
      enqueue(command, args, resolve, reject);
      // Does not wait for the next scheduled attempt to reconnect.
      start();
    });

  return {
    async read(nodeId, paths) {
      const result = await request("read", { node_id: nodeId, attribute_paths: paths });
      return (result as { attributes: Record<string, unknown> }).attributes;
    },
    async invoke({ nodeId, endpoint, cluster, name, payload = {} }) {
      await request("device_command", {
        node_id: nodeId,
        endpoint_id: endpoint,
        cluster_id: cluster,
        command_name: name,
        payload,
      });
    },
    start,
    isConnecting: () => connecting,
    isListening: () => listening,
    getDisconnectedSince: () => disconnectedSince,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      closed = true;
      disconnectedSince = null;
      clearTimeout(reconnectTimer);
      disconnect("The Matter client is closed");
    },
  };
}
