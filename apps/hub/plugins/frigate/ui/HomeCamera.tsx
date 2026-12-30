import { ChevronRight, Play } from "lucide-react-native";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import {
  formatTimeAgo,
  HomePicture,
  Icon,
  metrics,
  openSection,
  Text,
  useIsActive,
  useIsConnected,
  useNow,
  usePolling,
  useTheme,
} from "../../../client/sdk";
import type { FrigateCameraSummary, FrigateEventSummary } from "../types.js";
import { CAMERAS_REFRESH_MS, getActivity, getCameras, REFRESH_MS, TOPIC } from "./api";
import { describeEvent } from "./events";
import { Frame, LoadingOverlay, MessageOverlay } from "./Frame";
import { LatestFrame } from "./LatestFrame";

const PICTURE_MS = 15_000;
const TICK_MS = 10_000;
const PICTURE_ASPECT = 16 / 10;

function DoorPicture({ camera }: { camera: FrigateCameraSummary }) {
  const { name, friendlyName, online } = camera;
  const isConnected = useIsConnected();
  const [takenAt, setTakenAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  // Counts up the age that is written on the picture.
  useNow(useIsActive() && takenAt !== null, TICK_MS);
  const isLost = online === false;
  const age = takenAt === null ? null : formatTimeAgo(new Date(takenAt).toISOString());

  return (
    <HomePicture>
      <Pressable
        role="link"
        aria-label={`Watch ${friendlyName} live`}
        onPress={() => openSection("cameras", { camera: name, live: "1" })}
      >
        <Frame square aspectRatio={PICTURE_ASPECT}>
          <LatestFrame
            camera={name}
            label={friendlyName}
            intervalMs={PICTURE_MS}
            resizeMode="cover"
            onSettled={(loaded) => {
              setFailed(!loaded);
              if (loaded) setTakenAt(Date.now());
            }}
          />
          {takenAt === null && !failed && !isLost && isConnected && <LoadingOverlay />}
          {isLost && <MessageOverlay translucent message="The camera is offline" />}
          {takenAt === null && !isLost && (failed || !isConnected) && (
            <MessageOverlay message="No picture right now" />
          )}
          <View style={[styles.tag, styles.name]}>
            <Text size={12.5} weight="600" style={styles.onPicture}>
              {age && !isLost ? `${friendlyName}, ${age}` : friendlyName}
            </Text>
          </View>
          <View style={[styles.tag, styles.live]}>
            <Icon icon={Play} size={14} color="#ffffff" />
            <Text size={13} weight="600" style={styles.onPicture}>
              Live
            </Text>
          </View>
        </Frame>
      </Pressable>
    </HomePicture>
  );
}

function LastMoment({ event }: { event: FrigateEventSummary | undefined }) {
  const { colors } = useTheme();
  if (!event) {
    return (
      <Text color="muted" size={13}>
        Nobody has been seen lately
      </Text>
    );
  }
  const { id, camera, label, subLabel = null, receivedAt } = event;
  return (
    <Pressable
      role="link"
      accessibilityHint="Plays the video"
      onPress={() => openSection("cameras", { camera, eventId: id })}
      style={styles.moment}
    >
      <Text color="textSecondary" size={13.5} numberOfLines={1} style={styles.what}>
        {`${describeEvent({ label, subLabel })}, ${formatTimeAgo(receivedAt)}`}
      </Text>
      <Icon icon={ChevronRight} size={Platform.OS === "ios" ? 11 : 15} color={colors.muted} />
    </Pressable>
  );
}

/** Who is, or was, at the front door. */
export function HomeCamera() {
  const { data, error } = usePolling(getCameras, CAMERAS_REFRESH_MS);
  const { data: activity } = usePolling(getActivity, REFRESH_MS, TOPIC);
  // The front door is the one with a doorbell to talk through.
  const camera = data?.cameras.find(({ talk }) => talk) ?? data?.cameras[0];

  if (!data) {
    return (
      <HomePicture>
        <Frame square aspectRatio={PICTURE_ASPECT}>
          {error ? <MessageOverlay message="No picture right now" /> : <LoadingOverlay />}
        </Frame>
      </HomePicture>
    );
  }
  if (!camera) return null;
  return (
    <>
      {data.configured && <DoorPicture camera={camera} />}
      {activity && (
        <LastMoment event={activity.events.find((event) => event.camera === camera.name)} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  tag: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(0, 0, 0, 0.66)",
  },
  name: { left: 10, top: 10, paddingVertical: 5, paddingHorizontal: 11, borderRadius: 14 },
  live: {
    right: 10,
    bottom: 10,
    minHeight: metrics.touchTarget,
    paddingHorizontal: 16,
    borderRadius: metrics.touchTarget / 2,
  },
  onPicture: { color: "#ffffff" },
  moment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: metrics.touchTarget,
    marginTop: 8,
  },
  what: { flex: 1 },
});
