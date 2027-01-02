import { HttpError, z } from "../../server/sdk.js";
import type {
  FrigateActivity,
  FrigateCameraSummary,
  FrigateLiveStream,
  FrigateRecordedEvent,
} from "./types.js";

export const CAMERA_NAME = /^[A-Za-z0-9_-]{1,64}$/;
export const EVENT_ID = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const PLUGIN_URL = "/api/plugins/frigate";
export const EVENTS_URL = `${PLUGIN_URL}/events`;

const configSchema = z.object({
  cameras: z.record(
    z.string(),
    z.object({
      enabled: z.boolean().optional(),
      friendly_name: z.string().nullish(),
      ui: z.object({ order: z.number().optional() }).optional(),
      detect: z.object({ width: z.number().nullish(), height: z.number().nullish() }).optional(),
      live: z.object({ streams: z.record(z.string(), z.string()).nullish() }).optional(),
    }),
  ),
  go2rtc: z.object({ streams: z.record(z.string(), z.unknown()).nullish() }).nullish(),
});

const statsSchema = z.object({
  cameras: z.record(z.string(), z.object({ camera_fps: z.number() })),
});

const eventSchema = z.object({
  id: z.string().regex(EVENT_ID),
  camera: z.string(),
  label: z.string(),
  sub_label: z.union([z.string(), z.tuple([z.string()], z.unknown())]).nullish(),
  start_time: z.number(),
  end_time: z.number().nullish(),
  has_clip: z.boolean().nullish(),
  has_snapshot: z.boolean().nullish(),
});

export function parseAnswer<Schema extends z.ZodType>(
  schema: Schema,
  answer: unknown,
): z.output<Schema> {
  const { success, data } = schema.safeParse(answer);
  if (!success) throw new HttpError(502, { message: "Frigate sent an invalid answer" });
  return data;
}

const toIso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** go2rtc's FFmpeg sources only receive. A camera's speaker needs a direct RTSP source. */
function hasSpeaker(sources: unknown): boolean {
  return [sources].flat().some((source) => typeof source === "string" && /^rtsps?:/.test(source));
}

function listStreams(
  camera: string,
  configured: Record<string, string>,
  restreams: Record<string, unknown>,
): FrigateLiveStream[] {
  const streams = Object.entries(configured)
    .filter(([, name]) => CAMERA_NAME.test(name) && Object.hasOwn(restreams, name))
    .map(([label, name]) => ({ name, label }));
  if (streams.length > 0) return streams;
  return Object.hasOwn(restreams, camera) ? [{ name: camera, label: "Live" }] : [];
}

export interface CameraOptions {
  /** Frigate's answer about how its cameras are doing, if it gave one. */
  stats?: unknown;
  /** The camera at the door, which people can talk through. */
  doorbell?: string;
}

export function listConfiguredCameras(
  config: unknown,
  { stats, doorbell }: CameraOptions = {},
): FrigateCameraSummary[] {
  const { cameras, go2rtc } = parseAnswer(configSchema, config);
  const restreams = go2rtc?.streams ?? {};
  const rates = statsSchema.safeParse(stats).data?.cameras;
  return Object.entries(cameras)
    .filter(([name, { enabled }]) => enabled !== false && CAMERA_NAME.test(name))
    .sort(([, a], [, b]) => (a.ui?.order ?? 0) - (b.ui?.order ?? 0))
    .map(([name, { friendly_name, detect, live }]) => ({
      name,
      friendlyName: friendly_name || name,
      live: Object.hasOwn(restreams, name),
      aspectRatio: detect?.width && detect.height ? detect.width / detect.height : null,
      streams: listStreams(name, live?.streams ?? {}, restreams),
      talk: name === doorbell && hasSpeaker(restreams[name]),
      online: rates?.[name] ? rates[name].camera_fps > 0 : null,
    }));
}

export function listSeenCameras({ events, snapshots }: FrigateActivity): FrigateCameraSummary[] {
  const names = new Set([...snapshots, ...events].map(({ camera }) => camera));
  return [...names].sort().map((name) => ({
    name,
    friendlyName: name,
    live: false,
    aspectRatio: null,
    streams: [],
    talk: false,
    online: null,
  }));
}

export function normalizeEvents(rows: unknown): FrigateRecordedEvent[] {
  return parseAnswer(z.array(z.unknown()), rows).flatMap((row) => {
    const { success, data } = eventSchema.safeParse(row);
    if (!success) return [];
    const url = `${EVENTS_URL}/${data.id}`;
    const hasClip = data.has_clip ?? false;
    const hasSnapshot = data.has_snapshot ?? false;
    return {
      id: data.id,
      camera: data.camera,
      label: data.label,
      subLabel: (Array.isArray(data.sub_label) ? data.sub_label[0] : data.sub_label) ?? null,
      startTime: toIso(data.start_time),
      endTime: data.end_time == null ? null : toIso(data.end_time),
      hasClip,
      hasSnapshot,
      thumbnailUrl: `${url}/thumbnail`,
      snapshotUrl: hasSnapshot ? `${url}/snapshot` : null,
      clipUrl: hasClip ? `${url}/clip` : null,
    };
  });
}
