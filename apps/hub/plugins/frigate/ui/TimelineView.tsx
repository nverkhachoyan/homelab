import {
  memo,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Image, StyleSheet, View, type ViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { haptics, Text, useTheme } from "../../../client/sdk";
import type { RecordedRange } from "../types.js";
import { mediaSource } from "./api";
import { eventColor } from "./eventColor";
import type { FeedEvent } from "./events";
import {
  clockTicks,
  cutRange,
  groupMarkers,
  isMidnight,
  pickThumbnails,
  rankEvent,
  type Span,
  tickStep,
  watchableParts,
} from "./timeline";
import { useWheel } from "./useWheel";

const HOUR_S = 60 * 60;
const DEFAULT_SCALE = 240 / HOUR_S;
/** A second is wide enough to hit. */
const MAX_SCALE = 5;
/** A whole day and a little more fits on the screen. */
const LEAST_VISIBLE_S = 26 * HOUR_S;
const ZOOM_STEP = 2.5;

const THUMBNAIL = { width: 64, height: 48 };
const THUMBNAIL_ROOM = THUMBNAIL.width + 6;
const LABEL_ROOM = 66;
const TRACK_TOP = THUMBNAIL.height + 10;
const TRACK_HEIGHT = 22;
export const TIMELINE_HEIGHT = TRACK_TOP + TRACK_HEIGHT + 28;
const MIN_MARKER_PX = 4;
const JOIN_MARKERS_PX = 2;

/** How far from the middle things are drawn, in widths of the view. */
const DRAWN_WIDTHS = 1.6;
const REDRAW_WIDTHS = 0.8;
const REDRAW_ZOOM = 1.35;

const REPORT_MS = 50;
const GLIDE_S = 0.22;
const MAX_GLIDE_MS = 900;
const STEP_S = 60;

/** What was last drawn. Everything moves with the finger until there is a reason to draw again. */
interface Drawn {
  center: number;
  scale: number;
}

interface PlacedProps {
  /** Seconds from the origin. */
  from: number;
  to?: number;
  minimum?: number;
  scale: SharedValue<number>;
  style: object;
  children?: ReactNode;
}

function Placed({ from, to, minimum = 0, scale, style, children }: PlacedProps) {
  const placed = useAnimatedStyle(() => ({
    transform: [{ translateX: from * scale.value }],
    ...(to === undefined ? {} : { width: Math.max(minimum, (to - from) * scale.value) }),
  }));
  return <Animated.View style={[style, placed]}>{children}</Animated.View>;
}

interface TrackProps {
  origin: number;
  drawn: Drawn;
  width: number;
  bounds: Span;
  ranges: RecordedRange[];
  events: FeedEvent[];
  scale: SharedValue<number>;
  onPicture: boolean;
}

const tickLabel = (time: number, step: number) => {
  const date = new Date(time * 1000);
  if (isMidnight(time)) {
    return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  }
  return date.toLocaleTimeString([], {
    hour: "numeric",
    ...(step < HOUR_S && { minute: "2-digit" }),
    ...(step < 60 && { second: "2-digit" }),
  });
};

const Track = memo(function Track({
  origin,
  drawn,
  width,
  bounds,
  ranges,
  events,
  scale,
  onPicture,
}: TrackProps) {
  const { colors } = useTheme();
  const reach = (width * DRAWN_WIDTHS) / drawn.scale;
  const span = {
    start: Math.max(bounds.start, drawn.center - reach),
    end: Math.min(bounds.end, drawn.center + reach),
  };
  const step = tickStep(drawn.scale, LABEL_ROOM);
  const markers = groupMarkers(events, span, JOIN_MARKERS_PX / drawn.scale);
  const thumbnails = pickThumbnails(events, span, THUMBNAIL_ROOM / drawn.scale);
  const recordedColor = onPicture ? "rgba(255, 255, 255, 0.42)" : colors.borderStrong;
  const lineColor = onPicture ? "rgba(255, 255, 255, 0.6)" : colors.muted;
  return (
    <>
      <Placed
        from={span.start - origin}
        to={span.end - origin}
        scale={scale}
        style={[
          styles.track,
          styles.unrecorded,
          { borderColor: onPicture ? "rgba(255, 255, 255, 0.3)" : colors.borderStrong },
        ]}
      />
      {ranges.map((range) => {
        const part = cutRange(range, span);
        return (
          part && (
            <Placed
              key={range.start}
              from={part.start - origin}
              to={part.end - origin}
              minimum={2}
              scale={scale}
              style={[styles.track, { backgroundColor: recordedColor }]}
            />
          )
        );
      })}
      {markers.flatMap((marker) => {
        const main = marker.events.reduce((a, b) => (rankEvent(b) < rankEvent(a) ? b : a));
        return watchableParts(marker, ranges).map((part) => (
          <Placed
            key={part.start}
            from={part.start - origin}
            to={part.end - origin}
            minimum={MIN_MARKER_PX}
            scale={scale}
            style={[styles.track, styles.marker, { backgroundColor: eventColor(main, colors) }]}
          />
        ));
      })}
      {clockTicks(span, step).map((time) => (
        <Placed key={time} from={time - origin} scale={scale} style={styles.tick}>
          <View
            style={[
              styles.tickLine,
              { backgroundColor: lineColor },
              isMidnight(time) && styles.midnight,
            ]}
          />
          <Text
            size={isMidnight(time) ? 11.5 : 10.5}
            weight={isMidnight(time) ? "700" : "400"}
            color={isMidnight(time) ? "text" : "muted"}
            numberOfLines={1}
            maxFontSizeMultiplier={1.25}
            style={[styles.tickLabel, onPicture && styles.white]}
          >
            {tickLabel(time, step)}
          </Text>
        </Placed>
      ))}
      {thumbnails.map(({ time, event }) => (
        <Placed
          key={time}
          from={time - origin}
          scale={scale}
          style={[
            styles.thumbnail,
            { backgroundColor: colors.surface2, borderColor: eventColor(event, colors) },
          ]}
        >
          {event.thumbnail && (
            <Image
              source={mediaSource(event.thumbnail)}
              resizeMode="cover"
              fadeDuration={0}
              style={StyleSheet.absoluteFill}
            />
          )}
        </Placed>
      ))}
    </>
  );
});

export interface TimelineHandle {
  zoomIn(): void;
  zoomOut(): void;
}

interface TimelineViewProps {
  ref?: Ref<TimelineHandle>;
  /** Seconds since 1970, a few seconds old at most. */
  now: number;
  /** The moment in the middle, or null for live. */
  time: number | null;
  /** Where the oldest video starts. */
  earliest: number;
  /** How the moment is read out. */
  description: string;
  ranges: RecordedRange[];
  events: FeedEvent[];
  /** For lying on the picture, whatever the theme is. */
  onPicture?: boolean;
  onVisible(span: Span): void;
  onScrub(time: number): void;
  onSeek(time: number): void;
  onOpenAt(event: FeedEvent): void;
  onStep(seconds: number): void;
}

/**
 * All of the time that can be watched, as one long strip below a fixed needle. The strip is moved
 * and zoomed on the UI thread, so it keeps up with the finger while the app is busy loading.
 */
export function TimelineView({
  ref,
  now,
  time,
  earliest,
  description,
  ranges,
  events,
  onPicture = false,
  onVisible,
  onScrub,
  onSeek,
  onOpenAt,
  onStep,
}: TimelineViewProps) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const container = useRef<ViewInstance>(null);
  const [width, setWidth] = useState(0);
  const target = time ?? now;
  // Positions are measured from here, as large numbers would make small steps uneven.
  const [origin] = useState(() => Math.floor(target));
  const [drawn, setDrawn] = useState<Drawn>({ center: target, scale: DEFAULT_SCALE });

  const center = useSharedValue(target);
  const scale = useSharedValue(DEFAULT_SCALE);
  /** Whether a finger, or what it set in motion, decides where the strip is. */
  const held = useSharedValue(false);
  const start = useSharedValue({ center: 0, scale: 0 });
  const limits = useSharedValue({ start: earliest, end: now });
  const minScale = width > 0 ? width / LEAST_VISIBLE_S : 0;
  const reported = useSharedValue(0);
  const redrawnAt = useSharedValue<Drawn>({ center: target, scale: DEFAULT_SCALE });

  useEffect(() => {
    limits.value = { start: Math.min(earliest, now), end: now };
  }, [limits, earliest, now]);

  // Follows the video, unless a finger is on it.
  useEffect(() => {
    if (held.value) return;
    const distance = Math.abs(target - center.value) * scale.value;
    center.value =
      distance > 8 && distance < width * 3 && !reducedMotion
        ? withTiming(target, { duration: 260, easing: Easing.out(Easing.cubic) })
        : target;
  }, [target, center, held, scale, width, reducedMotion]);

  const redraw = (next: Drawn) => setDrawn(next);
  useAnimatedReaction(
    () => ({ center: center.value, scale: scale.value }),
    (next) => {
      const last = redrawnAt.value;
      const moved = Math.abs(next.center - last.center) * next.scale;
      const zoomed = Math.max(next.scale / last.scale, last.scale / next.scale);
      if (moved < width * REDRAW_WIDTHS && zoomed < REDRAW_ZOOM) return;
      redrawnAt.value = next;
      runOnJS(redraw)(next);
    },
    [width],
  );

  const latest = useRef({ onVisible, onScrub, onSeek });
  latest.current = { onVisible, onScrub, onSeek };
  useEffect(() => {
    if (width === 0) return;
    const reach = (width * DRAWN_WIDTHS) / drawn.scale;
    latest.current.onVisible({ start: drawn.center - reach, end: drawn.center + reach });
  }, [drawn, width]);

  const eventTimes = useMemo(
    () => events.map(({ startTime }) => Date.parse(startTime) / 1000),
    [events],
  );
  const passed = useRef(0);
  const countPassed = (at: number) => eventTimes.filter((eventTime) => eventTime <= at).length;
  const begin = (at: number) => {
    passed.current = countPassed(at);
  };
  const report = (at: number) => {
    const count = countPassed(at);
    if (count !== passed.current) haptics.selection();
    passed.current = count;
    latest.current.onScrub(at);
  };
  const settle = (at: number) => latest.current.onSeek(at);

  useAnimatedReaction(
    () => center.value,
    (at, previous) => {
      if (!held.value || at === previous) return;
      const time = Date.now();
      if (time - reported.value < REPORT_MS) return;
      reported.value = time;
      runOnJS(report)(at);
    },
  );

  const clampCenter = (at: number) => {
    "worklet";
    return Math.min(Math.max(at, limits.value.start), limits.value.end);
  };
  const clampScale = (next: number) => {
    "worklet";
    return Math.min(Math.max(next, minScale), MAX_SCALE);
  };
  /** Ends a movement where it would come to rest by itself. */
  const release = (velocity: number) => {
    "worklet";
    const distance = (velocity * GLIDE_S) / scale.value;
    const rest = clampCenter(center.value + distance);
    const pixels = Math.abs(rest - center.value) * scale.value;
    const finish = (finished?: boolean) => {
      "worklet";
      if (!finished) return;
      held.value = false;
      runOnJS(settle)(rest);
    };
    if (pixels < 2) {
      center.value = rest;
      finish(true);
      return;
    }
    center.value = withTiming(
      rest,
      { duration: Math.min(MAX_GLIDE_MS, 250 + pixels), easing: Easing.out(Easing.poly(4)) },
      finish,
    );
  };

  const pan = Gesture.Pan()
    .maxPointers(1)
    // Swiping up and down still scrolls the page.
    .activeOffsetX([-6, 6])
    .failOffsetY([-14, 14])
    .onStart(() => {
      cancelAnimation(center);
      if (!held.value) runOnJS(begin)(center.value);
      held.value = true;
      start.value = { center: center.value, scale: scale.value };
    })
    .onUpdate(({ translationX }) => {
      center.value = clampCenter(start.value.center - translationX / scale.value);
    })
    .onEnd(({ velocityX }, success) => {
      release(success ? -velocityX : 0);
    });
  const pinch = Gesture.Pinch()
    .onStart(() => {
      start.value = { center: center.value, scale: scale.value };
    })
    .onUpdate(({ scale: factor }) => {
      scale.value = clampScale(start.value.scale * factor);
    });

  const tap = (x: number, y: number) => {
    const at = center.value + (x - width / 2) / scale.value;
    const reach = (width * DRAWN_WIDTHS) / drawn.scale;
    const thumbnails =
      y < TRACK_TOP
        ? pickThumbnails(
            events,
            { start: drawn.center - reach, end: Math.min(now, drawn.center + reach) },
            THUMBNAIL_ROOM / drawn.scale,
          )
        : [];
    const tapped = thumbnails.find((thumbnail) => {
      const left = (thumbnail.time - at) * scale.value;
      return left <= 0 && left > -THUMBNAIL.width;
    });
    haptics.selection();
    if (tapped) onOpenAt(tapped.event);
    else onSeek(Math.min(Math.max(at, earliest), now));
  };
  const press = Gesture.Tap()
    .maxDistance(8)
    .runOnJS(true)
    .onEnd(({ x, y }, success) => {
      if (success) tap(x, y);
    });
  const gesture = Gesture.Simultaneous(pinch, Gesture.Exclusive(pan, press));

  const zoomBy = (factor: number) => {
    const next = Math.min(Math.max(scale.value * factor, minScale), MAX_SCALE);
    scale.value = reducedMotion
      ? next
      : withTiming(next, { duration: 220, easing: Easing.out(Easing.cubic) });
  };
  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomBy(ZOOM_STEP),
    zoomOut: () => zoomBy(1 / ZOOM_STEP),
  }));

  const wheelEnd = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(wheelEnd.current), []);
  useWheel(container, {
    onPan: (distance) => {
      if (!held.value) begin(center.value);
      held.value = true;
      const at = Math.min(Math.max(center.value + distance / scale.value, earliest), now);
      center.value = at;
      // Browsers do not say when a wheel or a touchpad has stopped.
      clearTimeout(wheelEnd.current);
      wheelEnd.current = setTimeout(() => {
        held.value = false;
        settle(at);
      }, 180);
    },
    onZoom: (factor) => {
      scale.value = Math.min(Math.max(scale.value * factor, minScale), MAX_SCALE);
    },
  });

  const strip = useAnimatedStyle(
    () => ({
      transform: [{ translateX: width / 2 + (origin - center.value) * scale.value }],
    }),
    [width, origin],
  );
  const bounds = useMemo(() => ({ start: earliest, end: now }), [earliest, now]);

  return (
    <GestureDetector gesture={gesture} touchAction="pan-y">
      <View
        ref={container}
        accessible
        role="slider"
        aria-label="Timeline of saved video"
        aria-valuetext={description}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) =>
          onStep(actionName === "increment" ? STEP_S : -STEP_S)
        }
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        style={styles.timeline}
        {...keyboardProps(onStep, zoomBy)}
      >
        {width > 0 && (
          <Animated.View pointerEvents="none" style={[styles.strip, strip]}>
            <Track
              origin={origin}
              drawn={drawn}
              width={width}
              bounds={bounds}
              ranges={ranges}
              events={events}
              scale={scale}
              onPicture={onPicture}
            />
          </Animated.View>
        )}
        <View pointerEvents="none" style={styles.playhead}>
          <View style={[styles.needle, { backgroundColor: onPicture ? "#ffffff" : colors.text }]} />
        </View>
      </View>
    </GestureDetector>
  );
}

/** Only browsers have keys to handle, which React Native's types do not know about. */
function keyboardProps(onStep: (seconds: number) => void, zoomBy: (factor: number) => void) {
  const actions: Record<string, () => void> = {
    ArrowLeft: () => onStep(-10),
    ArrowRight: () => onStep(10),
    "+": () => zoomBy(ZOOM_STEP),
    "=": () => zoomBy(ZOOM_STEP),
    "-": () => zoomBy(1 / ZOOM_STEP),
  };
  return {
    tabIndex: 0,
    onKeyDown: (event: { key?: string; preventDefault?(): void }) => {
      const action = actions[event.key ?? ""];
      if (!action) return;
      event.preventDefault?.();
      action();
    },
  } as object;
}

const styles = StyleSheet.create({
  timeline: { height: TIMELINE_HEIGHT, overflow: "hidden" },
  strip: { position: "absolute", top: 0, left: 0, width: 1, height: TIMELINE_HEIGHT },
  track: {
    position: "absolute",
    left: 0,
    top: TRACK_TOP,
    height: TRACK_HEIGHT,
    borderRadius: 4,
  },
  unrecorded: { borderWidth: 1, borderStyle: "dashed" },
  marker: { borderRadius: 3 },
  tick: {
    position: "absolute",
    top: TRACK_TOP + TRACK_HEIGHT,
    left: -50,
    width: 100,
    alignItems: "center",
  },
  tickLine: { width: 1, height: 7 },
  midnight: { width: 2, height: 10 },
  tickLabel: { textAlign: "center", fontVariant: ["tabular-nums"] },
  white: { color: "#ffffff" },
  thumbnail: {
    position: "absolute",
    top: 0,
    left: 0,
    ...THUMBNAIL,
    overflow: "hidden",
    borderWidth: 2,
    borderRadius: 9,
    borderCurve: "continuous",
  },
  playhead: { ...StyleSheet.absoluteFill, alignItems: "center" },
  needle: { width: 3, height: TRACK_TOP + TRACK_HEIGHT + 4, borderRadius: 2 },
});
