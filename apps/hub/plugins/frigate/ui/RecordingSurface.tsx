import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { mediaSource } from "./api";
import { CameraPlayer } from "./CameraPlayer";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import { StillImage } from "./StillImage";
import { playbackPath, stillPath } from "./timeline";
import type { PlaybackControl } from "./usePlayback";

/** Pictures closer together than this look the same while scrubbing. */
const STILL_STEP_S = 5;

interface RecordingSurfaceProps {
  camera: string;
  cameraName: string;
  playback: PlaybackControl;
  sound: boolean;
}

/** Shows a still of the chosen moment until the recording plays from there. */
export function RecordingSurface({ camera, cameraName, playback, sound }: RecordingSurfaceProps) {
  const { time, scrubbing, recording, settled, paused, player } = playback;
  const [failed, setFailed] = useState<number | null>(null);
  const plays = settled && !scrubbing;
  const hasFailed = recording !== null && failed === recording.id && !scrubbing;
  return (
    <>
      {recording && !hasFailed && (
        <CameraPlayer
          key={recording.id}
          ref={player}
          source={mediaSource(playbackPath(camera, recording.playback))}
          kind="hls"
          label={`Recording from ${cameraName}`}
          paused={paused || scrubbing}
          muted={!sound}
          onReady={playback.onReady}
          onTime={playback.onTime}
          onEnd={playback.onEnd}
          onError={() => setFailed(recording.id)}
        />
      )}
      {!plays && time !== null && (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.cover]}>
          <StillImage
            path={stillPath(camera, Math.floor(time / STILL_STEP_S) * STILL_STEP_S, "small")}
            label={`${cameraName} at that moment`}
          />
          {hasFailed ? (
            <MessageOverlay
              translucent
              message="This recording could not be played."
              onRetry={() => {
                setFailed(null);
                playback.seek(time);
              }}
            />
          ) : (
            !scrubbing && <LoadingOverlay />
          )}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({ cover: { backgroundColor: "#000000" } });
