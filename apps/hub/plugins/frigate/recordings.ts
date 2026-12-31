import { HttpError, z } from "../../server/sdk.js";
import type { PreviewFrame, PreviewVideo, RecordedDay, RecordedRange } from "./types.js";

/** Frigate saves segments of about ten seconds, with tiny gaps between them. */
const MAX_JOINED_GAP_S = 3;

const segmentsSchema = z.array(
  z.object({ start_time: z.number(), end_time: z.number(), duration: z.number().nullish() }),
);

const summarySchema = z.array(
  z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hours: z.array(
      z.object({
        hour: z.coerce.number().int().min(0).max(23),
        duration: z.number().nullish(),
        events: z.number().nullish(),
      }),
    ),
  }),
);

const videosSchema = z.array(z.object({ src: z.string(), start: z.number(), end: z.number() }));

/** Either an hour as `<start>-<end>.mp4`, or a single picture as `<time>.webp`. */
export const PREVIEW_FILE = /^\d{1,12}(?:\.\d{1,9})?(?:-\d{1,12}(?:\.\d{1,9})?\.mp4|\.webp)$/;

function parse<Schema extends z.ZodType>(schema: Schema, answer: unknown): z.output<Schema> {
  const { success, data } = schema.safeParse(answer);
  if (!success) throw new HttpError(502, { message: "Frigate sent an invalid answer" });
  return data;
}

/** Joins Frigate's segments into the stretches of time that can be played, oldest first. */
export function joinSegments(answer: unknown): RecordedRange[] {
  const ranges: Required<RecordedRange>[] = [];
  const segments = parse(segmentsSchema, answer).sort((a, b) => a.start_time - b.start_time);
  for (const { start_time: start, end_time: end, duration } of segments) {
    const length = duration ?? end - start;
    const last = ranges.at(-1);
    if (last && start - last.end <= MAX_JOINED_GAP_S) {
      last.end = Math.max(last.end, end);
      last.length += length;
    } else {
      ranges.push({ start, end, length });
    }
  }
  return ranges.map((range) => ({ ...range, length: Math.round(range.length * 1000) / 1000 }));
}

export function listRecordedDays(answer: unknown): RecordedDay[] {
  return parse(summarySchema, answer)
    .map(({ day, hours }) => ({
      day,
      hours: hours
        .map(({ hour, duration, events }) => ({
          hour,
          seconds: Math.round(duration ?? 0),
          events: events ?? 0,
        }))
        .filter(({ seconds }) => seconds > 0)
        .sort((a, b) => a.hour - b.hour),
    }))
    .filter(({ hours }) => hours.length > 0)
    .sort((a, b) => a.day.localeCompare(b.day));
}

export function listVideos(camera: string, answer: unknown): PreviewVideo[] {
  const folder = `/clips/previews/${camera}/`;
  return parse(videosSchema, answer)
    .filter(({ src }) => src.startsWith(folder) && PREVIEW_FILE.test(src.slice(folder.length)))
    .map(({ src, start, end }) => ({ start, end, file: src.slice(folder.length) }))
    .sort((a, b) => a.start - b.start);
}

export function listFrames(camera: string, answer: unknown): PreviewFrame[] {
  const prefix = `preview_${camera}-`;
  return parse(z.array(z.string()), answer)
    .filter((name) => name.startsWith(prefix) && PREVIEW_FILE.test(name.slice(prefix.length)))
    .map((name) => ({
      time: Number.parseFloat(name.slice(prefix.length)),
      file: name.slice(prefix.length),
    }))
    .sort((a, b) => a.time - b.time);
}

/** Where Frigate has a file that `PREVIEW_FILE` allows. */
export function previewTarget(camera: string, file: string): string {
  return file.endsWith(".mp4")
    ? `/clips/previews/${camera}/${file}`
    : `/api/preview/preview_${camera}-${file}/thumbnail.webp`;
}
