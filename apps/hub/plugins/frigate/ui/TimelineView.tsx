import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { haptics, Text, useTheme } from "../../../client/sdk";
import type { RecordedRange } from "../types.js";
import { mediaSource } from "./api";
import { eventColor } from "./eventColor";
import type { FeedEvent } from "./events";
import type { ScrollerHandle } from "./scroller";
import { TimelineScroller } from "./TimelineScroller";
import {
  DAY_S,
  groupMarkers,
  hourTicks,
  pickThumbnails,
  rankEvent,
  type Span,
  type TimelineThumbnail,
} from "./timeline";

const HOUR_S = 60 * 60;
const PX_PER_S = 240 / HOUR_S;
const QUARTER_S = 15 * 60;
const THUMBNAIL = { width: 58, height: 44 };
const THUMBNAIL_EVERY_S = (THUMBNAIL.width + 6) / PX_PER_S;
const TRACK_TOP = THUMBNAIL.height + 10;
const TRACK_HEIGHT = 14;
const HEIGHT = TRACK_TOP + TRACK_HEIGHT + 26;
const MIN_MARKER_PX = 4;
const JOIN_MARKERS_S = 10;

interface TrackProps {
  span: Span;
  ranges: RecordedRange[];
  events: FeedEvent[];
  thumbnails: TimelineThumbnail[];
}

const Track = memo(function Track({ span, ranges, events, thumbnails }: TrackProps) {
  const { colors } = useTheme();
  const place = ({ start, end }: Span, minimum = 0) => ({
    left: (Math.max(start, span.start) - span.start) * PX_PER_S,
    width: Math.max(minimum, (end - Math.max(start, span.start)) * PX_PER_S),
  });
  const markers = groupMarkers(events, span, JOIN_MARKERS_S);
  const quarters = Array.from(
    { length: Math.floor((span.end - span.start) / QUARTER_S) + 1 },
    (_, index) => span.start + index * QUARTER_S,
  );
  return (
    <>
      <View style={[styles.track, styles.unrecorded, { borderColor: colors.border }]} />
      {ranges.map((range) => (
        <View
          key={range.start}
          style={[styles.track, place(range), { backgroundColor: colors.borderStrong }]}
        />
      ))}
      {markers.map((marker) => {
        const main = marker.events.reduce((a, b) => (rankEvent(b) < rankEvent(a) ? b : a));
        return (
          <View
            key={marker.start}
            style={[
              styles.track,
              styles.marker,
              place(marker, MIN_MARKER_PX),
              { backgroundColor: eventColor(main, colors) },
            ]}
          />
        );
      })}
      {quarters.map((time) => (
        <View
          key={time}
          style={[
            styles.quarterLine,
            { left: (time - span.start) * PX_PER_S, backgroundColor: colors.borderStrong },
          ]}
        />
      ))}
      {hourTicks(span).map((time) => (
        <View key={time} style={[styles.tick, { left: (time - span.start) * PX_PER_S }]}>
          <View style={[styles.hourLine, { backgroundColor: colors.muted }]} />
          <Text size={10.5} color="muted" numberOfLines={1} style={styles.tickLabel}>
            {new Date(time * 1000).toLocaleTimeString([], { hour: "numeric" })}
          </Text>
        </View>
      ))}
      {thumbnails.map(({ time, event }) => (
        <View
          key={time}
          style={[
            styles.thumbnail,
            {
              left: (time - span.start) * PX_PER_S,
              backgroundColor: colors.surface2,
              borderColor: eventColor(event, colors),
            },
          ]}
        >
          {event.thumbnail && (
            <Image
              source={mediaSource(event.thumbnail)}
              resizeMode="cover"
              style={StyleSheet.absoluteFill}
            />
          )}
        </View>
      ))}
    </>
  );
});

interface TimelineProps {
  /** Seconds since 1970, a few seconds old at most. */
  now: number;
  /** The moment in the middle, or null for live. */
  time: number | null;
  /** How that moment is read out. */
  description: string;
  ranges: RecordedRange[];
  events: FeedEvent[];
  onScrub(time: number): void;
  onSeek(time: number): void;
  onOpenAt(event: FeedEvent): void;
  onStep(seconds: number): void;
}

const STEP_S = 60;

export function Timeline({
  now,
  time,
  description,
  ranges,
  events,
  onScrub,
  onSeek,
  onOpenAt,
  onStep,
}: TimelineProps) {
  const { colors } = useTheme();
  const scroller = useRef<ScrollerHandle>(null);
  const [width, setWidth] = useState(0);
  // A start that stays put keeps everything in place while the end moves on.
  const [start] = useState(() => Math.floor((now - DAY_S) / HOUR_S) * HOUR_S);
  const span = useMemo(() => ({ start, end: now }), [start, now]);
  const thumbnails = useMemo(() => pickThumbnails(events, span, THUMBNAIL_EVERY_S), [events, span]);
  const passed = useRef(0);

  const x = ((time ?? now) - start) * PX_PER_S;
  const contentWidth = (now - start) * PX_PER_S;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new width moves the middle
  useEffect(() => scroller.current?.moveTo(x), [x, width, contentWidth]);

  const timeOf = (position: number) => start + position / PX_PER_S;

  const scrub = (position: number) => {
    const at = timeOf(position);
    const count = thumbnails.filter((thumbnail) => thumbnail.time <= at).length;
    if (count !== passed.current) haptics.selection();
    passed.current = count;
    onScrub(at);
  };

  const tap = (position: number, y: number) => {
    const at = timeOf(position);
    const tapped =
      y < TRACK_TOP &&
      thumbnails.find((thumbnail) => {
        const left = (thumbnail.time - start) * PX_PER_S;
        return position >= left && position <= left + THUMBNAIL.width;
      });
    if (tapped) onOpenAt(tapped.event);
    else onSeek(Math.min(Math.max(at, start), now));
  };

  return (
    <View
      accessible
      role="slider"
      aria-label="Timeline of the last day"
      aria-valuetext={description}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) =>
        onStep(actionName === "increment" ? STEP_S : -STEP_S)
      }
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
      style={styles.timeline}
      {...keyboardProps(onStep)}
    >
      {width > 0 && (
        <TimelineScroller
          ref={scroller}
          width={width}
          contentWidth={contentWidth}
          height={HEIGHT}
          initial={x}
          onScrubStart={() => {
            passed.current = thumbnails.filter((thumbnail) => thumbnail.time <= timeOf(x)).length;
          }}
          onScrub={scrub}
          onScrubEnd={(position) => onSeek(timeOf(position))}
          onTap={tap}
        >
          <Track span={span} ranges={ranges} events={events} thumbnails={thumbnails} />
        </TimelineScroller>
      )}
      <View pointerEvents="none" style={styles.playhead}>
        <View style={[styles.needle, { backgroundColor: colors.text }]} />
      </View>
    </View>
  );
}

/** Only browsers have keys to handle, which React Native's types do not know about. */
function keyboardProps(onStep: (seconds: number) => void): object {
  return {
    tabIndex: 0,
    onKeyDown: (event: { key?: string; preventDefault?(): void }) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault?.();
      onStep(event.key === "ArrowRight" ? STEP_S : -STEP_S);
    },
  };
}

const styles = StyleSheet.create({
  timeline: { height: HEIGHT, overflow: "hidden" },
  track: { position: "absolute", top: TRACK_TOP, height: TRACK_HEIGHT, borderRadius: 3 },
  unrecorded: { left: 0, right: 0, borderWidth: StyleSheet.hairlineWidth },
  marker: { borderRadius: 2 },
  tick: { position: "absolute", top: TRACK_TOP + TRACK_HEIGHT, width: 60, marginLeft: -30 },
  hourLine: { alignSelf: "center", width: 1, height: 7 },
  quarterLine: { position: "absolute", top: TRACK_TOP + TRACK_HEIGHT, width: 1, height: 4 },
  tickLabel: { textAlign: "center", fontVariant: ["tabular-nums"] },
  thumbnail: {
    position: "absolute",
    top: 0,
    ...THUMBNAIL,
    overflow: "hidden",
    borderWidth: 1.5,
    borderRadius: 7,
  },
  playhead: { ...StyleSheet.absoluteFill, alignItems: "center" },
  needle: { width: 2.5, height: TRACK_TOP + TRACK_HEIGHT + 4, borderRadius: 2 },
});
