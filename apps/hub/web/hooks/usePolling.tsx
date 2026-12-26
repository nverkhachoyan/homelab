import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { errorMessage } from "../lib/format";

/** A mounting component reuses an answer this recent instead of asking again. */
const FRESH_MS = 1_000;
/** How long to wait before opening a new event stream after the browser gave up on one. */
const RECONNECT_MS = 30_000;

type Fetcher = () => Promise<unknown>;

interface Snapshot {
  data: unknown;
  error: string | null;
  loading: boolean;
}

/** What every hook using the same fetcher shares. */
interface Source {
  fetcher: Fetcher;
  snapshot: Snapshot;
  listeners: Set<() => void>;
  inFlight: Promise<unknown> | null;
  /** The running request may be out of date, so another one has to follow it. */
  stale: boolean;
  /** Counts local updates, which answers to earlier requests must not undo. */
  revision: number;
  loadedAt: number;
}

/** Kept after the last hook is gone, so a page shows the data at once when it opens again. */
const sources = new WeakMap<Fetcher, Source>();

function sourceFor(fetcher: Fetcher): Source {
  let source = sources.get(fetcher);
  if (!source) {
    source = {
      fetcher,
      snapshot: { data: null, error: null, loading: true },
      listeners: new Set(),
      inFlight: null,
      stale: false,
      revision: 0,
      loadedAt: 0,
    };
    sources.set(fetcher, source);
  }
  return source;
}

function publish(source: Source, changes: Partial<Snapshot>): void {
  source.snapshot = { ...source.snapshot, ...changes };
  for (const listener of source.listeners) listener();
}

/** Fetches, or joins the request that is already running. */
function load(source: Source): Promise<unknown> {
  if (source.inFlight) return source.inFlight;
  const { revision } = source;
  publish(source, { loading: true });
  const settle = (changes: Partial<Snapshot>) => {
    source.inFlight = null;
    const again = source.stale;
    source.stale = false;
    if (revision === source.revision) publish(source, { ...changes, loading: again });
    if (again) void load(source);
  };
  source.inFlight = new Promise((resolve) => resolve(source.fetcher())).then(
    (data) => {
      source.loadedAt = Date.now();
      settle({ data, error: null });
      return data;
    },
    (err: unknown) => {
      settle({ error: errorMessage(err, "Failed to load") });
      return null;
    },
  );
  return source.inFlight;
}

/** Fetches something that has changed, even if a request for it is already on its way. */
function invalidate(source: Source): Promise<unknown> {
  if (!source.inFlight) return load(source);
  source.stale = true;
  return source.inFlight.then(() => source.inFlight ?? load(source));
}

interface RefreshContextValue {
  version: number;
  refreshAll(): void;
  /** Refreshes the source when the server reports a change on the topic. */
  watchTopic(topic: string, source: Source): () => void;
}

const RefreshContext = createContext<RefreshContextValue>({
  version: 0,
  refreshAll: () => {},
  watchTopic: () => () => {},
});

/** The watched sources of each topic, with the number of hooks watching each. */
type Topics = Map<string, Map<Source, number>>;

/** Listens on one event stream for the whole app, and returns how to close it. */
function listenForChanges(topics: Topics): () => void {
  let stream: EventSource;
  let reconnectTimer: number | undefined;
  let hasConnected = false;
  // Hidden pages skip this, as they refresh when they are shown again.
  const refresh = (watched: Map<Source, number> | undefined) => {
    if (!document.hidden) for (const source of watched?.keys() ?? []) invalidate(source);
  };
  const connect = () => {
    stream = new EventSource("/api/events");
    stream.addEventListener("open", () => {
      // Changes may have been missed while there was no connection.
      if (hasConnected) for (const watched of topics.values()) refresh(watched);
      hasConnected = true;
    });
    stream.addEventListener("invalidate", (event: MessageEvent<string>) => {
      try {
        const { topic } = JSON.parse(event.data) as { topic: string };
        refresh(topics.get(topic));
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

export function RefreshProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const [topics] = useState<Topics>(() => new Map());
  const refreshAll = useCallback(() => setVersion((v) => v + 1), []);
  const watchTopic = useCallback(
    (topic: string, source: Source) => {
      const watched = topics.get(topic) ?? new Map<Source, number>();
      topics.set(topic, watched);
      watched.set(source, (watched.get(source) ?? 0) + 1);
      return () => {
        const count = watched.get(source) ?? 0;
        if (count > 1) watched.set(source, count - 1);
        else watched.delete(source);
      };
    },
    [topics],
  );

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    return listenForChanges(topics);
  }, [topics]);

  return <RefreshContext value={{ version, refreshAll, watchTopic }}>{children}</RefreshContext>;
}

export function useRefreshAll(): () => void {
  return useContext(RefreshContext).refreshAll;
}

export interface Polled<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  setData(update: T | ((prev: T | null) => T | null)): void;
  refresh(): Promise<T | null>;
}

export function usePolling<T>(
  fetcher: () => Promise<T>,
  intervalMs: number,
  options?: { topic?: string },
): Polled<T> {
  const { version, watchTopic } = useContext(RefreshContext);
  const source = sourceFor(fetcher);
  const topic = options?.topic;
  const seenVersion = useRef(version);

  const subscribe = useCallback(
    (listener: () => void) => {
      source.listeners.add(listener);
      return () => {
        source.listeners.delete(listener);
        // An old error should not greet the next visit.
        if (source.listeners.size === 0) source.snapshot = { ...source.snapshot, error: null };
      };
    },
    [source],
  );
  const { data, error, loading } = useSyncExternalStore(subscribe, () => source.snapshot);

  const refresh = useCallback(() => invalidate(source) as Promise<T | null>, [source]);
  const setData = useCallback(
    (update: T | ((prev: T | null) => T | null)) => {
      const next =
        typeof update === "function"
          ? (update as (prev: T | null) => T | null)(source.snapshot.data as T | null)
          : update;
      if (source.inFlight) {
        source.revision += 1;
        source.stale = true;
      }
      publish(source, { data: next, error: null });
    },
    [source],
  );

  useEffect(() => {
    const isForced = seenVersion.current !== version;
    seenVersion.current = version;
    const isFresh = !source.snapshot.error && Date.now() - source.loadedAt < FRESH_MS;
    if (isForced) void invalidate(source);
    else if (!isFresh) void load(source);
    const refreshIfVisible = () => {
      if (!document.hidden) void load(source);
    };
    const timer = window.setInterval(refreshIfVisible, intervalMs);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [source, intervalMs, version]);

  useEffect(() => (topic ? watchTopic(topic, source) : undefined), [topic, source, watchTopic]);

  return { data: data as T | null, error, loading, setData, refresh };
}
