import { errorMessage } from "./format.ts";

export type Fetcher = () => Promise<unknown>;

export interface Snapshot {
  data: unknown;
  error: string | null;
  loading: boolean;
}

/** What every hook using the same fetcher shares. */
export interface Source {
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

let sources = new WeakMap<Fetcher, Source>();

/** Requests still running keep writing to the sources dropped here, which nobody reads again. */
export function resetSources(): void {
  sources = new WeakMap();
}

export function sourceFor(fetcher: Fetcher): Source {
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

export function publish(source: Source, changes: Partial<Snapshot>): void {
  source.snapshot = { ...source.snapshot, ...changes };
  for (const listener of source.listeners) listener();
}

/** Fetches, or joins the request that is already running. */
export function load(source: Source): Promise<unknown> {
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
export function invalidate(source: Source): Promise<unknown> {
  if (!source.inFlight) return load(source);
  source.stale = true;
  return source.inFlight.then(() => source.inFlight ?? load(source));
}

export function setSourceData(source: Source, data: unknown): void {
  if (source.inFlight) {
    source.revision += 1;
    source.stale = true;
  }
  publish(source, { data, error: null });
}
