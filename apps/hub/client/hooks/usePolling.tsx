import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { invalidate, load, type Source, setSourceData, sourceFor } from "../lib/pollSource";
import { isInForeground, listenForChanges, onForeground } from "./live";

/** A mounting component reuses an answer this recent instead of asking again. */
const FRESH_MS = 1_000;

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
    // Hidden pages skip this, as they refresh when they are shown again.
    const refresh = (watched: Map<Source, number> | undefined) => {
      if (!isInForeground()) return;
      for (const source of watched?.keys() ?? []) void invalidate(source);
    };
    return listenForChanges({
      onChange: (topic) => refresh(topics.get(topic)),
      onReconnect: () => {
        for (const watched of topics.values()) refresh(watched);
      },
    });
  }, [topics]);

  const value = useMemo(
    () => ({ version, refreshAll, watchTopic }),
    [version, refreshAll, watchTopic],
  );
  return <RefreshContext value={value}>{children}</RefreshContext>;
}

const PollingActiveContext = createContext(true);

/** Pauses the polling below it, for pages that stay mounted while another one is shown. */
export function PollingScope({ active, children }: { active: boolean; children: ReactNode }) {
  return <PollingActiveContext value={active}>{children}</PollingActiveContext>;
}

/** Whether the page is the one being shown. */
export function useIsActive(): boolean {
  return useContext(PollingActiveContext);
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

export interface PollingOptions {
  topic?: string;
  enabled?: boolean;
}

export function usePolling<T>(
  fetcher: () => Promise<T>,
  intervalMs: number,
  { topic, enabled: requested = true }: PollingOptions = {},
): Polled<T> {
  const enabled = useContext(PollingActiveContext) && requested;
  const { version, watchTopic } = useContext(RefreshContext);
  const source = sourceFor(fetcher);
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
  const getSnapshot = () => source.snapshot;
  const { data, error, loading } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const refresh = useCallback(() => invalidate(source) as Promise<T | null>, [source]);
  const setData = useCallback(
    (update: T | ((prev: T | null) => T | null)) => {
      const next =
        typeof update === "function"
          ? (update as (prev: T | null) => T | null)(source.snapshot.data as T | null)
          : update;
      setSourceData(source, next);
    },
    [source],
  );

  useEffect(() => {
    if (!enabled) return;
    const isForced = seenVersion.current !== version;
    seenVersion.current = version;
    const isFresh = !source.snapshot.error && Date.now() - source.loadedAt < FRESH_MS;
    if (isForced) void invalidate(source);
    else if (!isFresh) void load(source);
    const timer = setInterval(() => {
      if (isInForeground()) void load(source);
    }, intervalMs);
    const stopWatching = onForeground(() => void load(source));
    return () => {
      clearInterval(timer);
      stopWatching();
    };
  }, [source, intervalMs, version, enabled]);

  useEffect(
    () => (topic && enabled ? watchTopic(topic, source) : undefined),
    [topic, source, watchTopic, enabled],
  );

  return { data: data as T | null, error, loading, setData, refresh };
}
