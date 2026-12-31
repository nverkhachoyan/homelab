import type { Logger } from "./logger.js";

export interface ShutdownServer {
  close(callback: () => void): void;
  closeIdleConnections?(): void;
  closeAllConnections?(): void;
}

export interface ShutdownOptions {
  server: ShutdownServer;
  onStart?(): void;
  stopServices(): Promise<void>;
  exit(code: number): void;
  log: Logger;
  drainTimeoutMs?: number;
  forceTimeoutMs?: number;
}

const DEFAULT_DRAIN_TIMEOUT_MS = 8_000;
const DEFAULT_FORCE_TIMEOUT_MS = 15_000;

/**
 * Coordinates graceful HTTP draining, service teardown/flushing, and a hard exit backstop.
 * If open connections do not drain within `drainTimeoutMs`, closes them so cleanup still runs.
 */
export function createShutdownHandler(options: ShutdownOptions): (signal: string) => void {
  const drainTimeoutMs = options.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;
  const forceTimeoutMs = options.forceTimeoutMs ?? DEFAULT_FORCE_TIMEOUT_MS;
  let shuttingDown = false;
  let stopPromise: Promise<void> | undefined;

  const stopOnce = () => {
    stopPromise ??= options.stopServices();
    return stopPromise;
  };

  return function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    options.log.info(`received ${signal}, shutting down`, { signal });
    options.onStart?.();

    let finished = false;
    const finish = (code: number) => {
      if (finished) return;
      finished = true;
      clearTimeout(drainTimer);
      clearTimeout(forceTimer);
      options.exit(code);
    };

    const forceTimer = setTimeout(() => {
      options.log.error("forced exit after shutdown timeout");
      finish(1);
    }, forceTimeoutMs);
    forceTimer.unref?.();

    const drainTimer = setTimeout(() => {
      options.log.warn("closing remaining open connections to finish shutdown");
      options.server.closeAllConnections?.();
      void stopOnce().finally(() => finish(1));
    }, drainTimeoutMs);
    drainTimer.unref?.();

    options.server.close(() => {
      clearTimeout(drainTimer);
      void stopOnce().finally(() => finish(0));
    });
    options.server.closeIdleConnections?.();
  };
}
