import { z } from "../../server/sdk.js";
import type { FrigateActivity, FrigateCameraSummary, FrigateRecordedEvent } from "./types.js";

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
    }),
  ),
  go2rtc: z.object({ streams: z.record(z.string(), z.unknown()).nullish() }).nullish(),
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

function parseAnswer<Schema extends z.ZodType>(schema: Schema, answer: unknown): z.output<Schema> {
  const { success, data } = schema.safeParse(answer);
  if (!success) throw new Error("Frigate sent an invalid answer");
  return data;
}

const toIso = (seconds: number) => new Date(seconds * 1000).toISOString();

export function listConfiguredCameras(config: unknown): FrigateCameraSummary[] {
  const { cameras, go2rtc } = parseAnswer(configSchema, config);
  return Object.entries(cameras)
    .filter(([name, { enabled }]) => enabled !== false && CAMERA_NAME.test(name))
    .sort(([, a], [, b]) => (a.ui?.order ?? 0) - (b.ui?.order ?? 0))
    .map(([name, { friendly_name }]) => ({
      name,
      friendlyName: friendly_name || name,
      live: Object.hasOwn(go2rtc?.streams ?? {}, name),
    }));
}

export function listSeenCameras({ events, snapshots }: FrigateActivity): FrigateCameraSummary[] {
  const names = new Set([...snapshots, ...events].map(({ camera }) => camera));
  return [...names].sort().map((name) => ({ name, friendlyName: name, live: false }));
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
