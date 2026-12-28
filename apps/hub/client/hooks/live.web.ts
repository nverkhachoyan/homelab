import type { ChangeListener } from "./live";

const RECONNECT_MS = 30_000;

export function isInForeground(): boolean {
  return !document.hidden;
}

export function onForeground(listener: () => void): () => void {
  const onVisibilityChange = () => {
    if (!document.hidden) listener();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => document.removeEventListener("visibilitychange", onVisibilityChange);
}

export function listenForChanges({ onChange, onReconnect }: ChangeListener): () => void {
  if (typeof EventSource === "undefined") return () => {};
  let stream: EventSource;
  let reconnectTimer: number | undefined;
  let hasConnected = false;
  const connect = () => {
    stream = new EventSource("/api/events");
    stream.addEventListener("open", () => {
      if (hasConnected) onReconnect();
      hasConnected = true;
    });
    stream.addEventListener("invalidate", (event: MessageEvent<string>) => {
      try {
        onChange((JSON.parse(event.data) as { topic: string }).topic);
      } catch (err) {
        console.warn("ignored an invalid event from the hub", err);
      }
    });
    stream.addEventListener("error", () => {
      // The browser reconnects by itself, except after an error response such as a proxy's 502.
      if (stream.readyState !== EventSource.CLOSED) return;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(connect, RECONNECT_MS);
    });
  };
  connect();
  return () => {
    window.clearTimeout(reconnectTimer);
    stream.close();
  };
}
