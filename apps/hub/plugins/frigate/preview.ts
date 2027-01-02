import {
  errorMessage,
  type Logger,
  type PushPreviewImage,
  type PushPreviewRef,
} from "../../server/sdk.js";
import { type FrigateFeed, isJpeg } from "./activity.js";
import type { FrigateClient } from "./client.js";
import { CAMERA_NAME, EVENT_ID } from "./normalize.js";

/** Android refuses larger notification images, and iOS gives the code that loads them 24 MB. */
const MAX_PREVIEW_BYTES = 1_000_000;
/** Cap each upstream fetch so a hung Frigate still falls back to MQTT inside iOS NSE's ~30 s budget. */
const FETCH_TIMEOUT_MS = 4_000;
/** The second is for pictures that are too large in the first. */
const SIZES = ["height=720&quality=80", "height=480&quality=70"];

export interface PushPreviewOptions {
  feed: Pick<FrigateFeed, "getFallbackSnapshotImage">;
  client?: Pick<FrigateClient, "getBytes">;
  log: Logger;
}

const isUsable = (image: Buffer) => isJpeg(image) && image.byteLength <= MAX_PREVIEW_BYTES;

/**
 * Finds the best picture that is still to be had: the event's own, then what its camera sees now,
 * and when Frigate cannot be asked, the last one that came over MQTT.
 */
export function createPushPreview({ feed, client, log }: PushPreviewOptions) {
  const download = async (path: string, signal?: AbortSignal): Promise<Buffer | undefined> => {
    if (!client) return undefined;
    try {
      for (const size of SIZES) {
        if (signal?.aborted) return undefined;
        const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
        const fetchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        const image = await client.getBytes(`${path}?${size}`, MAX_PREVIEW_BYTES, fetchSignal);
        if (image) return isUsable(image) ? image : undefined;
      }
    } catch (err) {
      log.debug(`no preview image from ${path}: ${errorMessage(err)}`);
    }
    return undefined;
  };

  return async (
    { eventId, camera, label }: PushPreviewRef,
    signal?: AbortSignal,
  ): Promise<PushPreviewImage | null> => {
    const id = eventId && EVENT_ID.test(eventId) ? eventId : undefined;
    const name = camera && CAMERA_NAME.test(camera) ? camera : undefined;

    let image = id ? await download(`/api/events/${id}/snapshot.jpg`, signal) : undefined;
    if (!image && name) image = await download(`/api/${name}/latest.jpg`, signal);
    if (!image && name) {
      const cached = feed.getFallbackSnapshotImage(name, label);
      if (cached && isUsable(cached)) image = cached;
    }
    return image ? { body: new Uint8Array(image), contentType: "image/jpeg" } : null;
  };
}
