import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Text, useIsActive } from "../../../client/sdk";
import { mediaSource } from "./api";
import { CameraPlayer } from "./CameraPlayer";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import { clockLabel, dayKey, longDayLabel } from "./history";
import { ScrubPreview } from "./ScrubPreview";
import { StillImage } from "./StillImage";
import { isRecorded, playbackPath, stillPath } from "./timeline";
import type { PlaybackControl } from "./usePlayback";

/** A connection that comes back should not need anyone to press a button. */
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000];
/** Longer than any jump takes, so something must be wrong. */
const STALLED_MS = 20_000;

interface RecordingSurfaceProps {
  camera: string;
  cameraName: string;
  playback: PlaybackControl;
  sound: boolean;
  /** Lets go of the player while something else is shown. */
  covered: boolean;
}

/** Shows what was recorded, and never an empty player. */
export function RecordingSurface({
  camera,
  cameraName,
  playback,
  sound,
  covered,
}: RecordingSurfaceProps) {
  const { time, scrubbing, recording, settled, paused, speed, player, footage, missing } = playback;
  const isActive = useIsActive();
  const [failed, setFailed] = useState<number | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const hasFailed = recording !== null && failed === recording.id && !scrubbing;
  const plays = settled && !scrubbing && !playback.searching && !hasFailed;
  const isLoading = !scrubbing && !missing && !hasFailed && (!plays || (waiting && !paused));

  useEffect(() => {
    if (plays && !waiting) setAttempts(0);
  }, [plays, waiting]);

  const retry = () => {
    setFailed(null);
    playback.retry();
  };
  const delay = RETRY_DELAYS_MS[attempts];
  // biome-ignore lint/correctness/useExhaustiveDependencies: each failure is retried once
  useEffect(() => {
    if (!hasFailed || delay === undefined || !isActive) return;
    const timer = setTimeout(() => {
      setAttempts((count) => count + 1);
      retry();
    }, delay);
    return () => clearTimeout(timer);
  }, [hasFailed, delay, isActive]);

  const recordingId = recording?.id;
  useEffect(() => {
    if (!isLoading || recordingId === undefined || !isActive) return;
    const timer = setTimeout(() => setFailed(recordingId), STALLED_MS);
    return () => clearTimeout(timer);
  }, [isLoading, recordingId, isActive]);

  if (time === null) return null;
  const isKnown = footage.rangesOn(dayKey(time * 1000)) !== null;
  const inGap = scrubbing && isKnown && !isRecorded(time, footage.ranges);
  // While a day is being looked up, the time is only a guess.
  const isCertain =
    scrubbing || !playback.searching || (isKnown && isRecorded(time, footage.ranges));
  const label = `${cameraName} at that moment`;
  const cannotLoad = playback.searching && footage.error !== null;
  return (
    <>
      {recording && !hasFailed && !missing && (
        <CameraPlayer
          key={recording.id}
          ref={player}
          source={mediaSource(playbackPath(camera, recording.playback))}
          kind="hls"
          label={`Recording from ${cameraName}`}
          paused={paused || scrubbing || playback.searching || !isActive || covered}
          muted={!sound}
          speed={speed}
          onReady={playback.onReady}
          onTime={playback.onTime}
          onWaiting={setWaiting}
          onEnd={playback.onEnd}
          onError={() => setFailed(recording.id)}
        />
      )}
      {!plays && (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.cover]}>
          {isCertain && !inGap && !missing && (
            <ScrubPreview camera={camera} day={footage.day} time={time} label={label} />
          )}
          {!scrubbing && !missing && (
            <StillImage
              path={playback.searching ? null : stillPath(camera, time, "small")}
              label={label}
            />
          )}
          {inGap && (
            <View style={styles.message}>
              <Text size={15} weight="600" style={styles.white}>
                No video here
              </Text>
              <Text size={13} style={styles.faint}>
                Keep going to the next colored part
              </Text>
            </View>
          )}
          {missing && (
            <View style={styles.message}>
              <Text role="status" size={15} weight="600" style={styles.white}>
                {`No video was saved on ${longDayLabel(footage.day)}.`}
              </Text>
              <Button variant="primary" onPress={() => playback.go({ kind: "after", time })}>
                Go to the next video
              </Button>
            </View>
          )}
          {hasFailed && (
            <MessageOverlay
              translucent
              message={`The video from ${clockLabel(time * 1000)} is not loading. ${
                delay === undefined ? "Check your internet connection." : "Trying again…"
              }`}
              onRetry={retry}
            />
          )}
          {cannotLoad && (
            <MessageOverlay
              translucent
              message="Saved video cannot be reached right now. Trying again…"
              onRetry={footage.refresh}
            />
          )}
        </View>
      )}
      {isLoading && !cannotLoad && <LoadingOverlay />}
    </>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: "#000000" },
  message: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    padding: 20,
  },
  white: { color: "#ffffff", textAlign: "center" },
  faint: { color: "rgba(255, 255, 255, 0.72)", textAlign: "center" },
});
