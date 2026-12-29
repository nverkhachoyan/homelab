import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  Button,
  metrics,
  setCallAudio,
  Text,
  useCanControl,
  useInForeground,
  useIsActive,
  useTheme,
} from "../../../client/sdk";
import type { FrigateCameraSummary, RecordedRange } from "../types.js";
import type { FeedEvent } from "./events";
import { FittedFrame } from "./FittedFrame";
import { FullScreen } from "./FullScreen";
import { dayBefore, dayLabel } from "./history";
import { LiveControls } from "./LiveControls";
import { LiveStatusBadge, PictureBadge } from "./LiveStatusBadge";
import { LiveSurface } from "./LiveSurface";
import { describeLive } from "./liveStatus";
import { PictureButtons, PlaybackControls } from "./PlaybackControls";
import { RecordingSurface } from "./RecordingSurface";
import { SnapshotSheet } from "./SnapshotSheet";
import { Timeline } from "./TimelineView";
import { isMicrophoneInUse } from "./talkStatus";
import { DAY_S, groupMarkers, neighborMarker, timelineSpan } from "./timeline";
import { useClock } from "./useClock";
import { useIsPhone } from "./useLandscape";
import { useLive } from "./useLive";
import { usePlayback } from "./usePlayback";
import { useTalk } from "./useTalk";

const CLOCK_MS = 10_000;
/** A moment to see someone arrive. */
const LEAD_IN_S = 5;
const JOIN_EVENTS_S = 60;

function describeMoment(timeS: number, nowMs: number): string {
  const today = dayBefore(nowMs, 0);
  const date = new Date(timeS * 1000);
  const clock = date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  return date.getTime() >= today.start ? clock : `${dayLabel(dayBefore(nowMs, 1))}, ${clock}`;
}

/** Until Frigate has said what it has, everything is worth a try. */
function assumeRecorded(nowMs: number): RecordedRange[] {
  const { end } = timelineSpan(nowMs / 1000);
  return [{ start: end - DAY_S, end }];
}

interface CameraStageProps {
  camera: FrigateCameraSummary;
  /** Events of the last day. */
  events: FeedEvent[];
  ranges: RecordedRange[] | null;
  /** Lets go of the camera while something else plays. */
  covered: boolean;
  /** Changes when someone at the door should be answered. */
  answer: number;
}

type FullScreenReason = "button" | "rotation" | "answer";

export function CameraStage({ camera, events, ranges, covered, answer }: CameraStageProps) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const active = useIsActive();
  const inForeground = useInForeground();
  const isPhone = useIsPhone();
  const mayTalk = useCanControl("frigate") && camera.talk;
  const now = useClock(CLOCK_MS, active && inForeground);

  const [source, setSource] = useState(camera.streams[0]?.name ?? camera.name);
  const [sound, setSound] = useState(false);
  const [stillsWork, setStillsWork] = useState(true);
  const [fullScreen, setFullScreen] = useState<FullScreenReason | null>(null);
  const [snapshot, setSnapshot] = useState<{ time: number; live: boolean } | null>(null);
  const playback = usePlayback(ranges ?? assumeRecorded(now));
  const isLive = playback.time === null;

  // Android hides the app behind its question about the microphone.
  const [asking, setAsking] = useState(false);
  const present = active && !covered && isLive && (inForeground || asking);
  const live = useLive(source, present && camera.live, sound);
  const talk = useTalk(camera.name, present && mayTalk);
  const micInUse = isMicrophoneInUse(talk.state);
  const status = describeLive(live.state, { online: camera.online, stillsWork });

  useEffect(() => setAsking(talk.state.phase === "asking"), [talk.state.phase]);

  const audio = micInUse ? "talk" : present && sound ? "listen" : "off";
  useEffect(() => {
    setCallAudio(audio).catch(() => {});
  }, [audio]);
  useEffect(() => () => void setCallAudio("off").catch(() => {}), []);

  const { goLive } = playback;
  const goLiveRef = useRef(goLive);
  goLiveRef.current = goLive;
  useEffect(() => {
    if (answer === 0) return;
    goLiveRef.current();
    setSnapshot(null);
    setSound(true);
    setFullScreen("answer");
  }, [answer]);

  const isSideways = Platform.OS !== "web" && isPhone && width > height;
  const canFill = active && !covered && isLive && !snapshot;
  const canFillRef = useRef(canFill);
  canFillRef.current = canFill;
  useEffect(() => {
    setFullScreen((current) => {
      if (isSideways) return current ?? (canFillRef.current ? "rotation" : null);
      return current === "rotation" ? null : current;
    });
  }, [isSideways]);

  const markers = useMemo(
    () => groupMarkers(events, { start: now / 1000 - DAY_S, end: now / 1000 }, JOIN_EVENTS_S),
    [events, now],
  );
  const time = playback.time ?? now / 1000;
  const previous = neighborMarker(markers, time - LEAD_IN_S, "previous");
  const next = neighborMarker(markers, time + LEAD_IN_S, "next");
  const openAt = (start: number) => playback.seek(start - LEAD_IN_S);
  const step = (seconds: number) => playback.seek(Math.floor(time) + seconds);

  const surface = isLive ? (
    <LiveSurface
      camera={camera}
      live={live}
      status={status}
      sound={sound}
      onStill={setStillsWork}
    />
  ) : (
    <RecordingSurface
      camera={camera.name}
      cameraName={camera.friendlyName}
      playback={playback}
      sound={sound}
    />
  );
  const showFullScreen = (reason: FullScreenReason | null) => {
    setFullScreen(reason);
    playback.reload();
  };
  const takeSnapshot = () => {
    setSnapshot({ time: Math.floor(playback.time ?? Date.now() / 1000), live: isLive });
  };
  const startTalking = {
    ...talk,
    start: () => {
      // Someone who talks wants to hear the answer.
      setSound(true);
      talk.start();
    },
  };
  const liveControls = {
    talk: mayTalk ? startTalking : null,
    sound,
    hasSound: live.hasSound !== false,
    onSound: setSound,
    onSnapshot: takeSnapshot,
  };
  const pictureButtons = { sound, onSound: setSound, onSnapshot: takeSnapshot };
  const playbackControls = {
    paused: playback.paused,
    onPaused: playback.setPaused,
    onStep: step,
    onPrevious: previous && (() => openAt(previous.start)),
    onNext: next && (() => openAt(next.start)),
  };
  const snapshotSheet = snapshot && (
    <SnapshotSheet camera={camera} {...snapshot} onClose={() => setSnapshot(null)} />
  );
  const description = playback.time === null ? "Live" : describeMoment(playback.time, now);

  return (
    <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <FittedFrame aspectRatio={camera.aspectRatio} maxHeightShare={0.55}>
        {fullScreen === null && surface}
        <View style={styles.badges}>
          {isLive ? (
            <LiveStatusBadge status={status} />
          ) : (
            <PictureBadge>{description}</PictureBadge>
          )}
          {isLive && camera.streams.length > 1 && (
            <QualityButton streams={camera.streams} value={source} onChange={setSource} />
          )}
        </View>
        {!isLive && (
          <View style={styles.pictureButtons}>
            <PictureButtons {...pictureButtons} onFullscreen={() => showFullScreen("button")} />
          </View>
        )}
      </FittedFrame>

      <View style={styles.body}>
        <View style={styles.controls}>
          {isLive ? (
            <LiveControls {...liveControls} onFullscreen={() => showFullScreen("button")} />
          ) : (
            <PlaybackControls {...playbackControls} />
          )}
        </View>
        <View style={styles.moment}>
          <Text size={13.5} weight="600" style={styles.time} numberOfLines={1}>
            {isLive ? "Last 24 hours" : description}
          </Text>
          {!isLive && (
            <Button size="sm" variant="primary" onPress={goLive}>
              Back to live
            </Button>
          )}
        </View>
      </View>
      <Timeline
        now={now / 1000}
        time={playback.time}
        description={description}
        ranges={ranges ?? NO_RANGES}
        events={events}
        onScrub={playback.scrub}
        onSeek={playback.seek}
        onOpenAt={(event) => openAt(Date.parse(event.startTime) / 1000)}
        onStep={step}
      />

      {fullScreen ? (
        <FullScreen
          title={isLive ? camera.friendlyName : description}
          status={
            isLive ? <LiveStatusBadge status={status} /> : <PictureButtons {...pictureButtons} />
          }
          landscape={fullScreen === "button"}
          busy={talk.state.phase !== "idle" || talk.state.problem !== null}
          controls={
            isLive ? (
              <LiveControls {...liveControls} onPicture />
            ) : (
              <PlaybackControls {...playbackControls} onPicture />
            )
          }
          sheet={snapshotSheet}
          onClose={() => showFullScreen(null)}
        >
          {surface}
        </FullScreen>
      ) : (
        snapshotSheet
      )}
    </View>
  );
}

const NO_RANGES: RecordedRange[] = [];

interface QualityButtonProps {
  streams: FrigateCameraSummary["streams"];
  value: string;
  onChange(stream: string): void;
}

function QualityButton({ streams, value, onChange }: QualityButtonProps) {
  const index = streams.findIndex(({ name }) => name === value);
  const following = streams[(index + 1) % streams.length];
  return (
    <Pressable
      role="button"
      aria-label={`Quality: ${streams[index]?.label}. Switch to ${following.label}`}
      hitSlop={10}
      onPress={() => onChange(following.name)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <PictureBadge>{streams[index]?.label ?? value}</PictureBadge>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: {
    overflow: "hidden",
    borderWidth: Platform.OS === "ios" ? 0 : 1,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
  },
  badges: {
    position: "absolute",
    top: 10,
    left: 10,
    right: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    pointerEvents: "box-none",
  },
  pictureButtons: { position: "absolute", right: 10, bottom: 10 },
  body: { gap: 14, paddingTop: 16, paddingHorizontal: 12 },
  controls: { width: "100%", maxWidth: 460, alignSelf: "center" },
  moment: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 36,
    paddingHorizontal: 4,
    paddingBottom: 6,
  },
  time: { flexShrink: 1, fontVariant: ["tabular-nums"] },
});
