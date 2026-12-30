import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { usePolling } from "../../../client/sdk";
import { mediaSource, previewsOf } from "./api";
import type { Day } from "./history";
import { PreviewPlayer } from "./PreviewPlayer";
import { StillImage } from "./StillImage";
import { previewPath, stillPath } from "./timeline";

const REFRESH_MS = 5 * 60_000;
/** Pictures closer together than this look the same while scrubbing. */
const STILL_STEP_S = 5;
/** Frames are only made when something moves, so the last one stays true for a while. */
const FRAME_LASTS_S = 10 * 60;

interface ScrubPreviewProps {
  camera: string;
  day: Day;
  time: number;
  label: string;
}

/** What the camera saw at a moment, fast enough to follow a finger. */
export function ScrubPreview({ camera, day, time, label }: ScrubPreviewProps) {
  const { data, error } = usePolling(previewsOf(day, camera), REFRESH_MS);
  const [ready, setReady] = useState<string | null>(null);
  const video = data?.videos.find(({ start, end }) => time >= start && time < end);
  const frame = data?.frames.findLast(
    (candidate) => candidate.time <= time && candidate.time > time - FRAME_LASTS_S,
  );
  // Making a still takes the server much longer, so it is only the last resort.
  const picture = video
    ? null
    : frame
      ? previewPath(camera, frame.file)
      : data || error
        ? stillPath(camera, Math.floor(time / STILL_STEP_S) * STILL_STEP_S, "small")
        : null;
  return (
    <View style={StyleSheet.absoluteFill}>
      <StillImage path={picture} label={label} />
      {video && (
        <View style={[StyleSheet.absoluteFill, { opacity: ready === video.file ? 1 : 0 }]}>
          <PreviewPlayer
            key={video.file}
            source={mediaSource(previewPath(camera, video.file))}
            position={time - video.start}
            onReady={() => setReady(video.file)}
          />
        </View>
      )}
    </View>
  );
}
