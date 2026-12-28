import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { formatWhen, metrics, Text } from "../../../client/sdk";
import type { FrigateCameraSummary } from "../types.js";
import { FittedFrame } from "./FittedFrame";
import type { MediaFile } from "./files";
import { fileName } from "./history";
import { MediaActions } from "./MediaActions";
import { MediaModal } from "./MediaModal";
import { StillImage } from "./StillImage";
import { stillPath } from "./timeline";

const RETRY_MS = 3_000;
/** Recordings are saved about ten seconds at a time, and a little later than they happen. */
const GIVE_UP_MS = 45_000;

interface SnapshotSheetProps {
  camera: FrigateCameraSummary;
  /** Seconds since 1970. */
  time: number;
  /** Whether that moment is only just being recorded. */
  live: boolean;
  onClose(): void;
}

/** The sharp picture comes from the recording, so a new one takes some seconds. */
export function SnapshotSheet({ camera, time, live, onClose }: SnapshotSheetProps) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"waiting" | "ready" | "failed">("waiting");
  const [openedAt] = useState(Date.now);
  const [retryNeeded, setRetryNeeded] = useState(false);
  const { name, friendlyName, aspectRatio } = camera;
  const sharp = stillPath(name, time, "full");

  useEffect(() => {
    if (!retryNeeded) return;
    const timer = setTimeout(() => {
      setRetryNeeded(false);
      setAttempt((count) => count + 1);
    }, RETRY_MS);
    return () => clearTimeout(timer);
  }, [retryNeeded]);

  const file: MediaFile | null =
    state === "ready"
      ? { path: sharp, name: fileName(name, time * 1000, "jpg"), type: "image/jpeg" }
      : null;

  return (
    <MediaModal
      title="Snapshot"
      detail={`${friendlyName} · ${formatWhen(new Date(time * 1000).toISOString())}`}
      onClose={onClose}
    >
      <View style={styles.frame}>
        <FittedFrame aspectRatio={aspectRatio} maxHeightShare={0.6}>
          {live && state !== "ready" && (
            <StillImage path={`cameras/${name}/latest?t=${openedAt}`} label="Snapshot preview" />
          )}
          <StillImage
            path={state === "failed" ? null : `${sharp}?try=${attempt}`}
            label={`Snapshot from ${friendlyName}`}
            onLoad={() => setState("ready")}
            onError={() => {
              if (Date.now() - openedAt > GIVE_UP_MS) setState("failed");
              else setRetryNeeded(true);
            }}
          />
        </FittedFrame>
      </View>
      <MediaActions file={file} what="picture" />
      {state !== "ready" && (
        <Text role="status" color="muted" size={12.5} style={styles.hint}>
          {state === "failed"
            ? "The full-quality picture is not available. Try taking another one."
            : "Getting the full-quality picture. This takes a few seconds."}
        </Text>
      )}
    </MediaModal>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: "hidden", borderRadius: metrics.controlRadius },
  hint: { textAlign: "center" },
});
