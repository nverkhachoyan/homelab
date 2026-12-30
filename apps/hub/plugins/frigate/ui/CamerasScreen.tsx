import { Camera } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import {
  Card,
  CardSkeleton,
  ChipGroup,
  Text,
  useInForeground,
  useIsActive,
  useLayout,
  useLinkParams,
  usePolling,
  useScrollToTop,
  useToast,
} from "../../../client/sdk";
import type { FrigateCameraSummary, FrigateSnapshotSummary } from "../types.js";
import {
  CAMERAS_REFRESH_MS,
  getActivity,
  getCameras,
  getEvent,
  mediaSource,
  REFRESH_MS,
  TOPIC,
} from "./api";
import { CameraStage } from "./CameraStage";
import { EventFeed } from "./EventFeed";
import { EventSheet } from "./EventSheet";
import { type FeedEvent, fromRecording, listEvents, snapshotPath } from "./events";
import { Frame, MessageOverlay } from "./Frame";
import { filterEvents, NO_FILTER } from "./history";
import { groupMoments, type Moment, momentAt } from "./moments";
import { LEAD_IN_S, type Wish } from "./seek";
import type { Span } from "./timeline";
import { useClock } from "./useClock";
import { usePlayback } from "./usePlayback";

const CLOCK_MS = 10_000;
const HOUR_S = 60 * 60;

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

interface LiveCameraProps extends CameraProps {
  /** What to show first, instead of live. */
  initial: Wish | null;
  /** Something to jump to, new for every time that it is asked for. */
  asked: { time: number | "live" } | null;
  onTime(time: number | null): void;
}

function LiveCamera({ camera, answer, opened, onOpen, initial, asked, onTime }: LiveCameraProps) {
  const { isWide, gap } = useLayout();
  const scrollToTop = useScrollToTop();
  const active = useIsActive();
  const inForeground = useInForeground();
  const now = useClock(CLOCK_MS, active && inForeground);
  const [filter, setFilter] = useState(NO_FILTER);
  const [visible, setVisible] = useState<Span>(() => {
    const middle = initial && "time" in initial ? initial.time : now / 1000;
    return { start: middle - HOUR_S, end: middle + HOUR_S };
  });
  const playback = usePlayback(camera.name, { now, visible, initial });
  const { footage, time, scrubbing, go, goLive } = playback;
  const moments = useMemo(
    () => groupMoments(filterEvents(footage.events, filter)),
    [footage.events, filter],
  );
  const { olderKey } = footage;
  const playing = time === null || scrubbing ? null : momentAt(moments, time, LEAD_IN_S);

  useEffect(() => onTime(time), [onTime, time]);
  const show = (moment: number | "live") =>
    moment === "live" ? goLive() : go({ kind: "at", time: moment - LEAD_IN_S });
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    if (asked) showRef.current(asked.time);
  }, [asked]);

  const open = (moment: Moment, shown: Moment[]) => {
    // What is still going on may not be saved yet, and then live shows it.
    if (moment.hasVideo || moment.end === null) {
      go({ kind: "at", time: moment.start - LEAD_IN_S });
      scrollToTop();
      return;
    }
    onOpen({ event: moment.main, shown: shown.map(({ main }) => main) });
  };

  return (
    <View style={isWide ? [styles.columns, { gap }] : { gap }}>
      <View style={isWide && styles.main}>
        <CameraStage
          camera={camera}
          playback={playback}
          moments={moments}
          now={now}
          covered={opened !== null}
          answer={answer}
          onVisible={setVisible}
        />
      </View>
      <View style={isWide && styles.side}>
        <EventFeed
          events={footage.dayEvents}
          error={footage.dayEvents ? null : footage.error}
          day={footage.day}
          filter={filter}
          playing={playing?.id ?? null}
          onFilter={setFilter}
          onOpen={open}
          onOlder={olderKey ? () => go({ kind: "day", key: olderKey }) : undefined}
        />
      </View>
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
  const [filter, setFilter] = useState(NO_FILTER);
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
        day={null}
        filter={filter}
        playing={null}
        onFilter={setFilter}
        onOpen={({ main }, shown) =>
          onOpen({ event: main, shown: shown.map((moment) => moment.main) })
        }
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
  const [asked, setAsked] = useState<{ time: number | "live" } | null>(null);
  /** Another camera shows the same moment, which is how one follows someone around the house. */
  const lastTime = useRef<number | null>(null);
  const rememberTime = useCallback((time: number | null) => {
    lastTime.current = time;
  }, []);
  const { camera: linkedCamera, label, eventId, live } = params;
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
    if (live) setAsked({ time: "live" });
    if (!eventId) return;
    getEvent(eventId).then(
      (found) => {
        const event = fromRecording(found);
        // Whoever taps on an alert wants to see what it was about.
        if (event.clip || !event.endTime) setAsked({ time: Date.parse(event.startTime) / 1000 });
        else setOpened({ event, shown: [] });
      },
      () => toast("err", "That event is not saved any more"),
    );
  }, [isReady, linkedCamera, label, eventId, live, clear, toast]);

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

  const nameOf = (name: string) =>
    data.cameras.find((candidate) => candidate.name === name)?.friendlyName ?? name;
  const shared = { camera, answer, opened, onOpen: setOpened };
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
          onChange={(name) => {
            setChosen(name);
            setAsked(null);
          }}
        />
      )}
      {data.configured ? (
        <LiveCamera
          key={camera.name}
          {...shared}
          initial={lastTime.current === null ? null : { kind: "at", time: lastTime.current }}
          asked={asked}
          onTime={rememberTime}
        />
      ) : (
        <SnapshotCamera key={camera.name} {...shared} />
      )}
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
  // With "flex", the height from before a turn would be taken for the width after it.
  main: { flexGrow: 3, width: 0 },
  side: { flexGrow: 2, width: 0 },
});
