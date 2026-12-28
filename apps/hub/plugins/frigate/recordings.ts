import { z } from "../../server/sdk.js";
import type { RecordedRange } from "./types.js";

/** Frigate saves segments of about ten seconds, with tiny gaps between them. */
const MAX_JOINED_GAP_S = 3;

const segmentsSchema = z.array(z.object({ start_time: z.number(), end_time: z.number() }));

/** Joins Frigate's segments into the stretches of time that can be played, oldest first. */
export function joinSegments(answer: unknown): RecordedRange[] {
  const { success, data } = segmentsSchema.safeParse(answer);
  if (!success) throw new Error("Frigate sent an invalid answer");
  const ranges: RecordedRange[] = [];
  for (const { start_time: start, end_time: end } of data.sort(
    (a, b) => a.start_time - b.start_time,
  )) {
    const last = ranges.at(-1);
    if (last && start - last.end <= MAX_JOINED_GAP_S) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  return ranges;
}
