import type { ScheduledMove } from "../types.js";

export const MAX_MOVES = 12;

/** A move while it is being typed. */
export interface MoveDraft {
  id: number;
  at: string;
  openPercent: string;
}

/** Accepts `7:30`, `0730` and `730`, as number pads have no colon. */
export function parseTime(text: string): string | null {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [, hours, minutes] = match;
  if (Number(hours) > 23 || Number(minutes) > 59) return null;
  return `${hours.padStart(2, "0")}:${minutes}`;
}

export function parsePercent(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const percent = Number(text);
  return percent <= 100 ? percent : null;
}

export function parseMoves(
  drafts: MoveDraft[],
): { moves: ScheduledMove[]; error: null } | { moves: null; error: string } {
  const moves: ScheduledMove[] = [];
  for (const draft of drafts) {
    const at = parseTime(draft.at);
    if (at === null) return { moves: null, error: "Enter each time as HH:MM, like 19:00." };
    const openPercent = parsePercent(draft.openPercent);
    if (openPercent === null) return { moves: null, error: "Enter a percentage from 0 to 100." };
    if (moves.some((move) => move.at === at)) {
      return { moves: null, error: `${at} is used more than once.` };
    }
    moves.push({ at, openPercent });
  }
  return { moves, error: null };
}
