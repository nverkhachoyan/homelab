import { Camera } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import {
  Card,
  CardSkeleton,
  ChipGroup,
  Text,
  useIsActive,
  useLayout,
  useLinkParams,
  usePolling,
  useToast,
} from "../../../client/sdk";
import type { FrigateCameraSummary, FrigateSnapshotSummary } from "../types.js";
import {
  CAMERAS_REFRESH_MS,
  eventsOf,
  getActivity,
  getCameras,
  getEvent,
  mediaSource,
  REFRESH_MS,
  recordingsOf,
  TOPIC,
} from "./api";
import { CameraStage } from "./CameraStage";
import { EventFeed } from "./EventFeed";
import { EventSheet } from "./EventSheet";
import { type FeedEvent, fromRecording, listEvents, snapshotPath } from "./events";
import { Frame, MessageOverlay } from "./Frame";
import { dayBefore, eventsOfDay, HISTORY_DAYS } from "./history";
import { useClock } from "./useClock";

const CLOCK_MS = 60_000;

interface Opened {
  event: FeedEvent;
  /** The list it was opened from. */
  shown: FeedEvent[];
}

interface CameraProps {
  camera: FrigateCameraSummary;
  answer: number;
  opened: Opened | null;
  onOpen(opened: Opened | null): void;
}

function LiveCamera({ camera, answer, opened, onOpen }: CameraProps) {
  const { isWide, gap } = useLayout();
  const now = useClock(CLOCK_MS, useIsActive());
  const [ago, setAgo] = useState(0);
  const activity = usePolling(getActivity, REFRESH_MS, TOPIC);
  const ranges = usePolling(recordingsOf(camera.name), REFRESH_MS);
  const today = usePolling(eventsOf(dayBefore(now, 0)), REFRESH_MS, TOPIC);
  const yesterday = usePolling(eventsOf(dayBefore(now, 1)), REFRESH_MS);
  const chosen = usePolling(eventsOf(dayBefore(now, ago)), REFRESH_MS, { enabled: ago > 1 });

  const own = (events: FeedEvent[]) => events.filter((event) => event.camera === camera.name);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `own` only depends on the camera
  const recent = useMemo(
    () => own(listEvents(today.data ?? [], activity.data, Date.now())),
    [today.data, activity.data, camera.name],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `own` only depends on the camera
  const lastDay = useMemo(
    () => [...recent, ...own((yesterday.data ?? []).map((event) => fromRecording(event)))],
    [recent, yesterday.data, camera.name],
  );

  const source = [today, yesterday][ago] ?? chosen;
  const day = dayBefore(now, ago);
  const events = ago === 0 ? recent : own((source.data ?? []).map((event) => fromRecording(event)));
  const days = Array.from({ length: HISTORY_DAYS }, (_, index) => dayBefore(now, index));

  const history = (
    <EventFeed
      events={source.data && eventsOfDay(events, day)}
      error={source.error}
      days={days}
      ago={ago}
      onDay={setAgo}
      onOpen={(event, shown) => onOpen({ event, shown })}
    />
  );
  return (
    <View style={isWide ? [styles.columns, { gap }] : { gap }}>
      <View style={isWide && styles.main}>
        <CameraStage
          camera={camera}
          events={lastDay}
          ranges={ranges.data}
          covered={opened !== null}
          answer={answer}
        />
      </View>
      <View style={isWide && styles.side}>{history}</View>
    </View>
  );
}

function LatestSnapshot({
  camera,
  snapshots,
}: {
  camera: string;
  snapshots: FrigateSnapshotSummary[];
}) {
  const latest = snapshots.find((snapshot) => snapshot.camera === camera);
  if (!latest) return <MessageOverlay message="No snapshot from this camera yet." />;
  const label = `Latest ${latest.label} seen by the ${camera} camera`;
  return (
    <Image
      source={mediaSource(snapshotPath(latest))}
      alt={label}
      aria-label={label}
      resizeMode="contain"
      style={StyleSheet.absoluteFill}
    />
  );
}

/** All there is when the hub only knows Frigate through MQTT. */
function SnapshotCamera({ camera, onOpen }: CameraProps) {
  const { gap } = useLayout();
  const activity = usePolling(getActivity, REFRESH_MS, TOPIC);
  const events = listEvents(null, activity.data, Date.now()).filter(
    (event) => event.camera === camera.name,
  );
  return (
    <View style={{ gap }}>
      <Card icon={Camera} title={camera.friendlyName}>
        <Frame aspectRatio={camera.aspectRatio}>
          <LatestSnapshot camera={camera.name} snapshots={activity.data?.snapshots ?? []} />
        </Frame>
      </Card>
      <EventFeed
        events={activity.data && events}
        error={activity.error}
        days={[]}
        ago={0}
        onDay={() => {}}
        onOpen={(event, shown) => onOpen({ event, shown })}
      />
    </View>
  );
}

export function CamerasScreen() {
  const { gap } = useLayout();
  const active = useIsActive();
  const toast = useToast();
  const { params, clear } = useLinkParams();
  const { data, error } = usePolling(getCameras, CAMERAS_REFRESH_MS);
  const [chosen, setChosen] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [answer, setAnswer] = useState(0);
  const { camera: linkedCamera, label, eventId } = params;
  const isReady = active && data !== null;

  useEffect(() => {
    if (!isReady || (!linkedCamera && !eventId)) return;
    clear();
    if (linkedCamera) setChosen(linkedCamera);
    setOpened(null);
    if (label === "doorbell") {
      setAnswer((count) => count + 1);
      return;
    }
    if (!eventId) return;
    getEvent(eventId).then(
      (event) => setOpened({ event: fromRecording(event), shown: [] }),
      () => toast("err", "Frigate does not have that event any more"),
    );
  }, [isReady, linkedCamera, label, eventId, clear, toast]);

  if (!data) {
    return (
      <Card icon={Camera} title="Cameras" error={error}>
        {!error && <CardSkeleton rows={4} />}
      </Card>
    );
  }
  const camera = data.cameras.find(({ name }) => name === chosen) ?? data.cameras[0];
  if (!camera) {
    return (
      <Card icon={Camera} title="Cameras" error={error}>
        <Text color="muted" size={13}>
          No cameras have been seen yet.
        </Text>
      </Card>
    );
  }

  const CameraView = data.configured ? LiveCamera : SnapshotCamera;
  const nameOf = (name: string) =>
    data.cameras.find((candidate) => candidate.name === name)?.friendlyName ?? name;
  return (
    <View style={{ gap }}>
      {data.cameras.length > 1 && (
        <ChipGroup<string>
          label="Camera"
          options={data.cameras.map(({ name, friendlyName }) => ({
            value: name,
            label: friendlyName,
          }))}
          value={camera.name}
          onChange={setChosen}
        />
      )}
      <CameraView
        key={camera.name}
        camera={camera}
        answer={answer}
        opened={opened}
        onOpen={setOpened}
      />
      {opened && (
        <EventSheet
          event={opened.event}
          events={opened.shown}
          cameraName={nameOf(opened.event.camera)}
          aspectRatio={camera.aspectRatio}
          onOpen={(event) => setOpened({ ...opened, event })}
          onClose={() => setOpened(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "flex-start" },
  main: { flex: 3, minWidth: 0 },
  side: { flex: 2, minWidth: 0 },
});
