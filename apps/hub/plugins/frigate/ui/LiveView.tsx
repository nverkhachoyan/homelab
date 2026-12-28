import { Maximize2, RefreshCw } from "lucide-react-native";
import { useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { Button, ChipGroup, Switch, Text } from "../../../client/sdk";
import type { FrigateCameraSummary, FrigateCameras, FrigateSnapshotSummary } from "../types.js";
import { mediaSource } from "./api";
import { CameraPlayer } from "./CameraPlayer";
import { snapshotPath } from "./events";
import { Frame, MessageOverlay } from "./Frame";
import { LatestFrame } from "./LatestFrame";
import { MediaModal } from "./MediaModal";

const STILL_MS = 30_000;
const LIVE_FRAME_MS = 1_000;

interface LiveViewProps {
  cameras: FrigateCameras;
  snapshots: FrigateSnapshotSummary[];
  /** Lets go of the stream while something else plays. */
  paused: boolean;
  onRefresh(): void;
}

function MqttSnapshot({
  camera,
  snapshots,
}: {
  camera: string;
  snapshots: FrigateSnapshotSummary[];
}) {
  const latest = snapshots.find((snapshot) => snapshot.camera === camera);
  if (!latest) return <MessageOverlay message="No snapshot from this camera yet." />;
  return (
    <Image
      source={mediaSource(snapshotPath(latest))}
      alt={`Latest ${latest.label} seen by the ${camera} camera`}
      aria-label={`Latest ${latest.label} seen by the ${camera} camera`}
      resizeMode="contain"
      style={StyleSheet.absoluteFill}
    />
  );
}

export function LiveView({ cameras, snapshots, paused, onRefresh }: LiveViewProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  const camera: FrigateCameraSummary | undefined =
    cameras.cameras.find(({ name }) => name === chosen) ?? cameras.cameras[0];
  if (!camera) {
    return (
      <Text color="muted" size={13}>
        No cameras have been seen yet.
      </Text>
    );
  }

  const { name, friendlyName } = camera;
  const { configured } = cameras;
  const showsVideo = configured && live && camera.live && !videoFailed;
  const showsFrames = configured && live && !showsVideo;

  const useWebRtc = Platform.OS === "web";
  const feed = showsVideo ? (
    <CameraPlayer
      source={mediaSource(
        useWebRtc ? `cameras/${name}/webrtc` : `cameras/${name}/live/stream.m3u8`,
      )}
      kind={useWebRtc ? "webrtc" : "hls"}
      live
      label={`Live video from ${friendlyName}`}
      onError={() => setVideoFailed(true)}
    />
  ) : configured ? (
    <LatestFrame
      key={name}
      camera={name}
      label={`Latest image from ${friendlyName}`}
      intervalMs={live ? LIVE_FRAME_MS : STILL_MS}
      refreshCount={refreshCount}
    />
  ) : (
    <MqttSnapshot camera={name} snapshots={snapshots} />
  );

  const refresh = () => {
    setVideoFailed(false);
    setRefreshCount((count) => count + 1);
    onRefresh();
  };

  return (
    <View style={styles.view}>
      {cameras.cameras.length > 1 && (
        <ChipGroup
          label="Camera"
          options={cameras.cameras.map((option) => ({
            value: option.name,
            label: option.friendlyName,
          }))}
          value={name}
          onChange={(next) => {
            setChosen(next);
            setVideoFailed(false);
          }}
        />
      )}
      <Frame>{!paused && !fullscreen && feed}</Frame>
      <View style={styles.controls}>
        <Text weight="500" numberOfLines={1} style={styles.name}>
          {friendlyName}
        </Text>
        {configured && (
          <Switch
            label="Live"
            checked={live}
            onChange={(next) => {
              setLive(next);
              setVideoFailed(false);
            }}
          />
        )}
        <Button variant="ghost" icon={RefreshCw} label="Refresh" onPress={refresh} />
        <Button
          variant="ghost"
          icon={Maximize2}
          label="Fullscreen"
          onPress={() => setFullscreen(true)}
        />
      </View>
      {showsFrames && (
        <Text role="status" color="muted" size={12}>
          Live video is not available, so this shows a new image every second.
        </Text>
      )}
      {fullscreen && (
        <MediaModal
          title={friendlyName}
          detail={configured && live ? "Live" : "Latest image"}
          onClose={() => setFullscreen(false)}
        >
          <Frame fill>{feed}</Frame>
        </MediaModal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  view: { gap: 12 },
  controls: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flex: 1, minWidth: 0 },
});
