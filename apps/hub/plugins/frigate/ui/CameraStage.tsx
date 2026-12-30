import { Clock, Gauge, Radio, Scissors, ZoomIn, ZoomOut } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import {
  Button,
  metrics,
  setCallAudio,
  Text,
  useInForeground,
  useIsActive,
  useLayout,
  useTheme,
} from "../../../client/sdk";
import type { FrigateCameraSummary } from "../types.js";
import { ClipSheet } from "./ClipSheet";
import { DayBar } from "./DayBar";
import { FittedFrame } from "./FittedFrame";
import { FullScreen } from "./FullScreen";
import { clockLabel, dateLabel, dayAt, dayBefore, dayFrom, dayLabel } from "./history";
import { LiveControls } from "./LiveControls";
import { LiveStatusBadge, PictureBadge } from "./LiveStatusBadge";
import { LiveSurface } from "./LiveSurface";
import { describeLive } from "./liveStatus";
import { type Moment, momentAt, neighborMoment } from "./moments";
import { PictureButtons, PlaybackControls } from "./PlaybackControls";
import { RecordingSurface } from "./RecordingSurface";
import { RoundButton } from "./RoundButton";
import { SnapshotSheet } from "./SnapshotSheet";
import { LEAD_IN_S } from "./seek";
import { TIMELINE_HEIGHT, type TimelineHandle, TimelineView } from "./TimelineView";
import { isMicrophoneInUse } from "./talkStatus";
import { type Span, suggestClip } from "./timeline";
import { useIsPhone } from "./useLandscape";
import { useLive } from "./useLive";
import { type PlaybackControl, SPEEDS } from "./usePlayback";
import { useTalk } from "./useTalk";
import { WhenSheet } from "./WhenSheet";

/** What is saved when nothing in particular is on screen, or something that takes long. */
const CLIP_S = 30;
const WHOLE_MOMENT_S = 2 * 60;
/** From here on, the time and the way back to live do not fit next to each other. */
const LARGE_TEXT = 1.3;

interface CameraStageProps {
  camera: FrigateCameraSummary;
  playback: PlaybackControl;
  /** What the previous and next buttons go through, newest first. */
  moments: Moment[];
  /** In milliseconds, renewed every few seconds. */
  now: number;
  /** Lets go of the camera while something else plays. */
  covered: boolean;
  /** Changes when someone at the door should be answered. */
  answer: number;
  onVisible(span: Span): void;
}

type FullScreenReason = "button" | "rotation" | "answer";

export function CameraStage({
  camera,
  playback,
  moments,
  now,
  covered,
  answer,
  onVisible,
}: CameraStageProps) {
  const { colors } = useTheme();
  const { width, height, fontScale } = useWindowDimensions();
  const active = useIsActive();
  const inForeground = useInForeground();
  const isPhone = useIsPhone();
  const mayTalk = camera.talk;

  const [source, setSource] = useState(camera.streams[0]?.name ?? camera.name);
  const [sound, setSound] = useState(false);
  const [stillsWork, setStillsWork] = useState(true);
  const [fullScreen, setFullScreen] = useState<FullScreenReason | null>(null);
  const [snapshot, setSnapshot] = useState<{ time: number; live: boolean } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [clip, setClip] = useState<Span | null>(null);
  const timeline = useRef<TimelineHandle>(null);
  const { footage, go } = playback;
  const isLive = playback.time === null;
  // On a phone, live leaves the room below it to what happened.
  const { isWide } = useLayout();
  const [lookingBack, setLookingBack] = useState(false);
  const showsTimeline = isWide || !isLive || lookingBack;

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

  const goLive = () => {
    setLookingBack(false);
    playback.goLive();
  };
  const goLiveRef = useRef(goLive);
  goLiveRef.current = goLive;
  useEffect(() => {
    if (answer === 0) return;
    goLiveRef.current();
    setSnapshot(null);
    setSound(true);
    setFullScreen("answer");
  }, [answer]);

  const time = playback.time ?? now / 1000;
  const previous = neighborMoment(moments, time, "previous");
  const next = neighborMoment(moments, time + LEAD_IN_S, "next");
  const openAt = (start: number) => go({ kind: "at", time: start - LEAD_IN_S });
  const step = (seconds: number) =>
    go({ kind: seconds > 0 ? "after" : "before", time: time + seconds });

  const { day, days, olderKey } = footage;
  const newerKey =
    day.ago === 0
      ? undefined
      : (days?.find((key) => key > day.key) ?? dayBefore(now, day.ago - 1).key);
  const goToDay = (key: string | undefined) => (key ? () => go({ kind: "day", key }) : null);
  const oldestDay = days?.[0] ?? dayBefore(now, 1).key;
  // A day that has nothing can still be looked at.
  const earliest = Math.min(dayFrom(oldestDay, now).start, day.start) / 1000;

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
      covered={covered || clip !== null || snapshot !== null}
    />
  );
  const showFullScreen = (reason: FullScreenReason | null) => {
    setFullScreen(reason);
    playback.reload();
  };

  const isSideways = Platform.OS !== "web" && isPhone && width > height;
  const canFill = active && !covered && !playback.missing && !snapshot && !choosing && !clip;
  const followTurn = useRef(() => {});
  followTurn.current = () => {
    if (isSideways && fullScreen === null && canFill) showFullScreen("rotation");
    if (!isSideways && fullScreen === "rotation") showFullScreen(null);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only turning the phone counts.
  useEffect(() => followTurn.current(), [isSideways]);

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
  const startClip = () => {
    const shown = momentAt(moments, time, LEAD_IN_S);
    setClip(
      shown?.end && shown.end - shown.start <= WHOLE_MOMENT_S
        ? { start: shown.start - LEAD_IN_S, end: shown.end + LEAD_IN_S }
        : suggestClip(time, footage.ranges, CLIP_S),
    );
  };
  const pictureButtons = { sound, onSound: setSound, onSnapshot: takeSnapshot };
  const playbackControls = {
    paused: playback.paused,
    onPaused: playback.setPaused,
    onStep: step,
    onPrevious: previous && (() => openAt(previous.start)),
    onNext: next && (() => openAt(next.start)),
  };
  const speedIndex = SPEEDS.indexOf(playback.speed);
  const nextSpeed = SPEEDS[(speedIndex + 1) % SPEEDS.length];
  const snapshotSheet = snapshot && (
    <SnapshotSheet camera={camera} {...snapshot} onClose={() => setSnapshot(null)} />
  );
  const clock = clockLabel(time * 1000, true);
  const heading = isLive
    ? "Live now"
    : playback.missing
      ? "No video"
      : playback.searching && !playback.scrubbing
        ? "Finding video…"
        : clock;
  const description = isLive ? "Live" : playback.missing ? dayLabel(day) : describe(time, now);
  const timelineView = (onPicture: boolean) => (
    <TimelineView
      ref={onPicture ? undefined : timeline}
      now={now / 1000}
      time={playback.time}
      earliest={earliest}
      description={description}
      ranges={footage.ranges}
      events={footage.events}
      onPicture={onPicture}
      onVisible={onVisible}
      onScrub={(at) => {
        // Scrubbing up to now must not take the strip away from under the finger.
        setLookingBack(true);
        playback.scrub(at);
      }}
      onSeek={(at) => go({ kind: "at", time: at })}
      onOpenAt={(event) => openAt(Date.parse(event.startTime) / 1000)}
      onStep={step}
    />
  );

  return (
    <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <FittedFrame aspectRatio={camera.aspectRatio} maxHeightShare={0.48}>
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
        {playback.notice && <Notice text={playback.notice} />}
        {!isLive && !playback.missing && (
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
        <View style={[styles.moment, fontScale > LARGE_TEXT && styles.stacked]}>
          <View style={styles.heading}>
            <Text size={20} weight="700" style={styles.time}>
              {heading}
            </Text>
            <Text size={13} color="muted">
              {isLive ? camera.friendlyName : dateLabel(day)}
            </Text>
          </View>
          {!isLive && (
            <Button variant="primary" icon={Radio} onPress={goLive}>
              Back to live
            </Button>
          )}
          {!showsTimeline && (
            <Button icon={Clock} onPress={() => setLookingBack(true)}>
              Look back
            </Button>
          )}
        </View>
        {showsTimeline && (
          <DayBar
            day={day}
            onOlder={goToDay(olderKey)}
            onNewer={goToDay(newerKey)}
            onChoose={() => setChoosing(true)}
          />
        )}
      </View>
      {showsTimeline &&
        (fullScreen === null ? timelineView(false) : <View style={{ height: TIMELINE_HEIGHT }} />)}
      {showsTimeline && (
        <View style={styles.tools}>
          <View style={styles.group}>
            <Button icon={Scissors} disabled={playback.missing} onPress={startClip}>
              Save video
            </Button>
            {!isLive && (
              <Button
                icon={Gauge}
                label={`Speed: ${playback.speed} times. Switch to ${nextSpeed} times`}
                onPress={() => playback.setSpeed(nextSpeed)}
              >
                {`${playback.speed}×`}
              </Button>
            )}
          </View>
          <View style={styles.group}>
            <RoundButton
              icon={ZoomOut}
              label="Show more time"
              onPress={() => timeline.current?.zoomOut()}
            />
            <RoundButton
              icon={ZoomIn}
              label="Show less time, in more detail"
              onPress={() => timeline.current?.zoomIn()}
            />
          </View>
        </View>
      )}

      {choosing && (
        <WhenSheet
          time={time}
          recorded={footage.recordedDays}
          cameraName={camera.friendlyName}
          onChoose={go}
          onClose={() => setChoosing(false)}
        />
      )}
      {clip && (
        <ClipSheet camera={camera} footage={footage} initial={clip} onClose={() => setClip(null)} />
      )}
      {fullScreen ? (
        <FullScreen
          title={isLive ? camera.friendlyName : description}
          status={
            isLive ? (
              <LiveStatusBadge status={status} />
            ) : (
              <PictureButtons {...pictureButtons} onLive={goLive} />
            )
          }
          landscape={fullScreen === "button"}
          busy={
            talk.state.phase !== "idle" ||
            talk.state.problem !== null ||
            playback.scrubbing ||
            (!isLive && playback.paused)
          }
          controls={
            isLive ? (
              <LiveControls {...liveControls} onPicture />
            ) : (
              <PlaybackControls {...playbackControls} onPicture />
            )
          }
          timeline={isLive ? null : timelineView(true)}
          sheet={snapshotSheet}
          onClose={() => showFullScreen(null)}
        >
          {surface}
          {playback.notice && <Notice text={playback.notice} />}
        </FullScreen>
      ) : (
        snapshotSheet
      )}
    </View>
  );
}

function describe(timeS: number, nowMs: number): string {
  const clock = clockLabel(timeS * 1000, true);
  const day = dayAt(timeS * 1000, nowMs);
  return day.ago === 0 ? clock : `${dayLabel(day)}, ${clock}`;
}

/** Says what happened to the time, where people are looking. */
function Notice({ text }: { text: string }) {
  return (
    <View role="status" pointerEvents="none" style={styles.notice}>
      <Text size={13} weight="600" style={styles.noticeText}>
        {text}
      </Text>
    </View>
  );
}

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
  body: { gap: 14, paddingTop: 16, paddingHorizontal: 12, paddingBottom: 14 },
  notice: {
    position: "absolute",
    top: 48,
    alignSelf: "center",
    maxWidth: "90%",
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
  },
  noticeText: { color: "#ffffff", textAlign: "center" },
  controls: { width: "100%", maxWidth: 460, alignSelf: "center" },
  moment: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 4,
  },
  stacked: { flexDirection: "column", flexWrap: "nowrap", alignItems: "stretch" },
  heading: { flexGrow: 1, flexShrink: 1, gap: 2 },
  time: { fontVariant: ["tabular-nums"] },
  tools: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 14,
  },
  group: { flexDirection: "row", alignItems: "center", gap: 8 },
});
