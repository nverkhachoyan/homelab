export interface CachedFetcherOptions<T> {
  ttlMs: number;
  load: () => Promise<T>;
  shouldCache?: (value: T) => boolean;
  now?: () => number;
}

export interface CachedFetcher<T> {
  get(): Promise<T>;
  invalidate(): void;
}

/** Caches a loaded value for `ttlMs` and shares one in-flight load between concurrent callers. */
export function createCachedFetcher<T>({
  ttlMs,
  load,
  shouldCache = () => true,
  now = () => Date.now(),
}: CachedFetcherOptions<T>): CachedFetcher<T> {
  let cached: { fetchedAt: number; value: T } | undefined;
  let inFlight: Promise<T> | undefined;
  let generation = 0;

  return {
    async get() {
      if (cached && now() - cached.fetchedAt < ttlMs) return cached.value;
      if (!inFlight) {
        const current = generation;
        const promise = load()
          .then((value) => {
            if (current === generation && shouldCache(value)) {
              cached = { fetchedAt: now(), value };
            }
            return value;
          })
          .finally(() => {
            if (inFlight === promise) inFlight = undefined;
          });
        inFlight = promise;
      }
      return inFlight;
    },
    invalidate() {
      cached = undefined;
      inFlight = undefined;
      generation += 1;
    },
  };
}
