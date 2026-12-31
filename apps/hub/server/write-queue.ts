import { errorMessage } from "./errors.js";
import type { Logger } from "./logger.js";

/** Serializes background persistence writes and contains per-write failures. */
export class WriteQueue {
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly log: Logger) {}

  enqueue(label: string, fn: () => Promise<void>): void {
    this.chain = this.chain.then(fn).catch((err: unknown) => {
      this.log.warn(`failed ${label}: ${errorMessage(err)}`);
    });
  }

  async flush(timeoutMs?: number): Promise<void> {
    if (timeoutMs === undefined) {
      await this.chain;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.chain,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
