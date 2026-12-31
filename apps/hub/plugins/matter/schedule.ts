import { errorMessage, type Logger, type Store } from "../../server/sdk.js";
import type { BlindsSchedule, NextMove, ScheduledMove } from "./types.js";

/** How long after its time a move is still made, for example after a restart or a lost message. */
const GRACE_MS = 30 * 60_000;

export interface ScheduleState extends BlindsSchedule {
  /** Moves up to this time are done, or were skipped because the schedule changed. */
  handledUntil?: string;
}

interface SchedulerOptions {
  name: string;
  store: Store<Partial<ScheduleState>>;
  log: Logger;
  moveTo(openPercent: number): Promise<unknown>;
  now?(): Date;
}

function occurrence(at: string, now: Date, dayOffset: number): Date {
  const [hours, minutes] = at.split(":").map(Number);
  const date = new Date(now);
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

export class Scheduler {
  private state: ScheduleState;
  private failed?: { at: string; since: string };

  constructor(private readonly options: SchedulerOptions) {
    this.state = { enabled: false, moves: [], ...options.store.read() };
  }

  get(): BlindsSchedule {
    const { enabled, moves } = this.state;
    return { enabled, moves };
  }

  /** Starts from now, so a time that has just passed does not move the blinds. */
  update({ enabled, moves }: BlindsSchedule): void {
    this.failed = undefined;
    this.save({
      enabled,
      moves: moves.toSorted((a, b) => a.at.localeCompare(b.at)),
      handledUntil: this.now().toISOString(),
    });
  }

  getNext(): NextMove | null {
    if (!this.state.enabled) return null;
    const now = this.now();
    const next = this.list(now, [0, 1]).find(({ date }) => date > now);
    return next ? { at: next.date.toISOString(), openPercent: next.openPercent } : null;
  }

  getAlerts(): Array<{ message: string; since: string }> {
    if (!this.failed) return [];
    const { at, since } = this.failed;
    return [
      { message: `${this.options.name}: the scheduled ${at} move did not get through.`, since },
    ];
  }

  /** Gives up on a move that did not get through. Returns whether there was one. */
  dropFailed(): boolean {
    if (!this.failed) return false;
    const { since } = this.failed;
    this.failed = undefined;
    this.save({ ...this.state, handledUntil: since });
    return true;
  }

  /** Makes the latest move that is due and has not been made yet. */
  async check(): Promise<void> {
    const { log, name, moveTo } = this.options;
    const { enabled, handledUntil } = this.state;
    if (!enabled) return;
    const now = this.now();
    const due = this.list(now, [-1, 0]).findLast(({ date }) => date <= now);
    if (!due || now.getTime() - due.date.getTime() > GRACE_MS) return;
    if (handledUntil && new Date(handledUntil) >= due.date) return;

    const before = this.state;
    try {
      await moveTo(due.openPercent);
      log.info(`${name}: scheduled ${due.at} move to ${due.openPercent}% open`);
      if (this.state !== before) return;
      this.failed = undefined;
      this.save({ ...this.state, handledUntil: due.date.toISOString() });
    } catch (err) {
      log.warn(`${name}: scheduled ${due.at} move failed: ${errorMessage(err)}`);
      if (this.state === before) {
        this.failed = { at: due.at, since: due.date.toISOString() };
      }
    }
  }

  private save(state: ScheduleState): void {
    this.state = state;
    this.options.store.write(state);
  }

  private list(now: Date, dayOffsets: number[]): Array<ScheduledMove & { date: Date }> {
    return dayOffsets
      .flatMap((day) =>
        this.state.moves.map((move) => ({ ...move, date: occurrence(move.at, now, day) })),
      )
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}
