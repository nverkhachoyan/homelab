import { Minus, Plus } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { ChipGroup, metrics, Text } from "../../../client/sdk";
import type { FrigateCameraSummary } from "../types.js";
import { FittedFrame } from "./FittedFrame";
import type { MediaFile } from "./files";
import { clockLabel, dayAt, fileName, longDayLabel } from "./history";
import { MediaActions } from "./MediaActions";
import { MediaModal } from "./MediaModal";
import { RoundButton } from "./RoundButton";
import { ScrubPreview } from "./ScrubPreview";
import {
  clipPath,
  describeSpan,
  gapBetween,
  MAX_CLIP_S,
  NOT_SAVED_YET_S,
  type Span,
} from "./timeline";
import type { CameraFootage } from "./useFootage";

const STEP_S = 5;
const LENGTHS = [15, 30, 60, 120, 300];
const LENGTH_LABELS: Record<number, string> = {
  15: "15 sec",
  30: "30 sec",
  60: "1 min",
  120: "2 min",
  300: "5 min",
};
const WORTH_SAYING_S = 2;

interface ClipSheetProps {
  camera: FrigateCameraSummary;
  footage: CameraFootage;
  /** What is chosen at first. */
  initial: Span;
  onClose(): void;
}

/** Chooses a stretch of video to keep. What it starts and ends with is on screen all the time. */
export function ClipSheet({ camera, footage, initial, onClose }: ClipSheetProps) {
  const [{ start, end }, setSpan] = useState<Span>(() => {
    const first = Math.floor(initial.start);
    const last = Math.floor(Math.min(initial.end, initial.start + MAX_CLIP_S));
    return { start: first, end: Math.max(last, first + STEP_S) };
  });
  const { width } = useWindowDimensions();
  const newest = Math.floor(Date.now() / 1000) - NOT_SAVED_YET_S;
  const length = end - start;
  const missing = gapBetween(start, end, footage.ranges);

  const canMove = (next: Span) =>
    next.end - next.start >= STEP_S && next.end - next.start <= MAX_CLIP_S && next.end <= newest;
  const move = (next: Span) => canMove(next) && setSpan(next);
  const setLength = (next: number) => {
    const nextEnd = Math.min(start + next, newest);
    setSpan({ start: nextEnd - next, end: nextEnd });
  };

  const file: MediaFile | null =
    missing < length - 1
      ? {
          path: clipPath(camera.name, { start, end }),
          name: fileName(camera.name, start * 1000, "mp4"),
          type: "video/mp4",
        }
      : null;
  const edges = [
    {
      title: "Starts",
      time: start,
      earlier: { start: start - STEP_S, end },
      later: { start: start + STEP_S, end },
    },
    {
      title: "Ends",
      time: end,
      earlier: { start, end: end - STEP_S },
      later: { start, end: end + STEP_S },
    },
  ];
  return (
    <MediaModal
      title="Save video"
      detail={`${camera.friendlyName} · ${longDayLabel(dayAt(start * 1000, Date.now()))}`}
      onClose={onClose}
    >
      <View style={styles.edges}>
        {edges.map(({ title, time, earlier, later }) => (
          <View key={title} style={styles.edge}>
            <View style={styles.frame}>
              <FittedFrame aspectRatio={camera.aspectRatio} maxHeightShare={0.4}>
                <ScrubPreview
                  camera={camera.name}
                  day={footage.day}
                  time={time}
                  label={`${title} with this picture`}
                />
              </FittedFrame>
            </View>
            <View style={styles.moment}>
              <Text size={12.5} color="muted">
                {title}
              </Text>
              <Text size={width < 380 ? 14 : 16} weight="600" style={styles.time}>
                {clockLabel(time * 1000, true)}
              </Text>
            </View>
            <View style={styles.steps}>
              <RoundButton
                icon={Minus}
                label={`${title} 5 seconds earlier`}
                caption="5 sec"
                disabled={!canMove(earlier)}
                onPress={() => move(earlier)}
              />
              <RoundButton
                icon={Plus}
                label={`${title} 5 seconds later`}
                caption="5 sec"
                disabled={!canMove(later)}
                onPress={() => move(later)}
              />
            </View>
          </View>
        ))}
      </View>
      <View style={styles.length}>
        <Text size={13.5} weight="600">
          {`Length: ${describeLength(length)}`}
        </Text>
        <ChipGroup
          label="Length"
          options={LENGTHS.map((value) => ({ value, label: LENGTH_LABELS[value] }))}
          value={length}
          onChange={setLength}
        />
      </View>
      {missing > WORTH_SAYING_S && (
        <Text role="status" size={13} color="warn">
          {file
            ? `${describeSpan(missing)} of this were not recorded and will be left out.`
            : "There is no video at this time."}
        </Text>
      )}
      <MediaActions key={`${start}-${end}`} file={file} what="video" />
      <Text size={12.5} color="muted" style={styles.hint}>
        Longer videos take a moment to get ready.
      </Text>
    </MediaModal>
  );
}

function describeLength(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return [minutes > 0 && `${minutes} min`, (rest > 0 || minutes === 0) && `${rest} sec`]
    .filter(Boolean)
    .join(" ");
}

const styles = StyleSheet.create({
  edges: { flexDirection: "row", gap: 12 },
  edge: { flex: 1, minWidth: 0, gap: 10 },
  frame: { overflow: "hidden", borderRadius: metrics.controlRadius },
  moment: { alignItems: "center", gap: 2 },
  time: { fontVariant: ["tabular-nums"] },
  steps: { flexDirection: "row", justifyContent: "center", gap: 20 },
  length: { gap: 10 },
  hint: { textAlign: "center" },
});
