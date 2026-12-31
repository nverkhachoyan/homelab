import { type ReactNode, useId, useRef, useState } from "react";
import {
  type GestureResponderEvent,
  Platform,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { haptics, metrics, Text, useTheme } from "../../../client/sdk";
import { ratioOf, type Scale, valueAt, valueForKey } from "./scale";

const THUMB = 24;
const TRACK = 6;
const DRAG_SLOP = 4;
const TAP_SLOP = 10;

export interface TrackStop {
  offset: number;
  color: string;
}

function GradientTrack({ stops }: { stops: readonly TrackStop[] }) {
  const id = `track-${useId().replace(/\W/g, "")}`;
  return (
    <Svg width="100%" height={TRACK}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          {stops.map(({ offset, color }) => (
            <Stop key={offset} offset={offset} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height={TRACK} rx={TRACK / 2} fill={`url(#${id})`} />
    </Svg>
  );
}

export interface SliderProps {
  label: string;
  labelWidth?: number;
  min: number;
  max: number;
  step?: number;
  value: number | null;
  disabled: boolean;
  /** Colors of the track. By default it is filled up to the handle. */
  track?: readonly TrackStop[];
  format(value: number | null): string;
  /** Replaces the formatted value on screen, but not for screen readers. */
  renderValue?(value: number | null): ReactNode;
  /** For a value that is shown elsewhere. */
  hideValue?: boolean;
  /** The value under the handle while it is being dragged, and then null. */
  onPreview?(value: number | null): void;
  /** From here on, the slider shows `value` again, which should be the new one by then. */
  onCommit(value: number): void;
}

/** Sends the value once the handle is let go, not on every step. */
export function DragSlider({
  label,
  labelWidth,
  min,
  max,
  step = 1,
  value,
  disabled,
  track,
  format,
  renderValue,
  hideValue = false,
  onPreview,
  onCommit,
}: SliderProps) {
  const { colors } = useTheme();
  const scale: Scale = { min, max, step };
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const width = useRef(0);
  const start = useRef({ x: 0, pageX: 0, pageY: 0 });

  const shown = draft ?? value;
  const position = Math.max(shown ?? min, min);
  const filled = `${ratioOf(position, scale) * 100}%` as const;

  const preview = (next: number | null) => {
    pending.current = next;
    setDraft(next);
    onPreview?.(next);
  };
  const commit = () => {
    const next = pending.current;
    if (next === null) return;
    preview(null);
    haptics.selection();
    onCommit(next);
  };
  const previewAt = (x: number) => {
    if (width.current <= THUMB) return;
    preview(valueAt((x - THUMB / 2) / (width.current - THUMB), scale));
  };
  const drag = ({ nativeEvent }: GestureResponderEvent) =>
    previewAt(start.current.x + nativeEvent.pageX - start.current.pageX);
  const pressKey = (key: string): boolean => {
    const next = disabled ? null : valueForKey(key, pending.current ?? position, scale);
    if (next === null) return false;
    preview(next);
    return true;
  };

  return (
    <View style={[styles.row, { opacity: disabled ? 0.6 : 1 }]}>
      <Text color="muted" size={13} style={{ minWidth: labelWidth }}>
        {label}
      </Text>
      {/* A tap lands on the inner view, which gives way to scrolling. The outer view takes over
          once the finger moves sideways, and then keeps the page still. */}
      <View
        accessible
        role="slider"
        aria-label={label}
        aria-disabled={disabled}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={position}
        aria-valuetext={format(shown)}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (pressKey(nativeEvent.actionName === "increment" ? "PageUp" : "PageDown")) commit();
        }}
        {...webKeyProps(disabled, pressKey, commit)}
        onLayout={({ nativeEvent }) => {
          width.current = nativeEvent.layout.width;
        }}
        onStartShouldSetResponderCapture={({ nativeEvent }) => {
          const { locationX, pageX, pageY } = nativeEvent;
          start.current = { x: locationX, pageX, pageY };
          return false;
        }}
        onMoveShouldSetResponder={({ nativeEvent }) => {
          const dx = Math.abs(nativeEvent.pageX - start.current.pageX);
          const dy = Math.abs(nativeEvent.pageY - start.current.pageY);
          return !disabled && dx > DRAG_SLOP && dx > dy;
        }}
        onResponderGrant={(event) => {
          drag(event);
          return true;
        }}
        onResponderMove={drag}
        onResponderRelease={commit}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={() => preview(null)}
        style={[styles.slider, Platform.OS === "web" && WEB_SLIDER]}
      >
        <View
          onStartShouldSetResponder={() => !disabled}
          onResponderRelease={({ nativeEvent }) => {
            if (Math.abs(nativeEvent.pageY - start.current.pageY) > TAP_SLOP) return;
            previewAt(start.current.x);
            commit();
          }}
          style={styles.touchArea}
        >
          <View style={styles.drawing}>
            {track ? (
              <GradientTrack stops={track} />
            ) : (
              <View style={[styles.track, { backgroundColor: colors.surface2 }]}>
                <View
                  style={[styles.fill, { width: filled, backgroundColor: colors.accentStrong }]}
                />
              </View>
            )}
            <View style={styles.rail}>
              <View style={[styles.thumb, { left: filled }]} />
            </View>
          </View>
        </View>
      </View>
      {!hideValue && (
        <View style={styles.value}>
          {renderValue?.(shown) ?? (
            <Text size={13} style={styles.valueText}>
              {format(shown)}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

function webKeyProps(disabled: boolean, onKey: (key: string) => boolean, commit: () => void) {
  if (Platform.OS !== "web") return {};
  return {
    tabIndex: disabled ? -1 : 0,
    onKeyDown: (event: { key: string; preventDefault(): void }) => {
      if (onKey(event.key)) event.preventDefault();
    },
    onKeyUp: commit,
    onBlur: commit,
  } as object;
}

// Lets browsers scroll the page vertically while horizontal drags reach the slider.
const WEB_SLIDER = { touchAction: "pan-y", cursor: "pointer", userSelect: "none" } as ViewStyle;

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  slider: { flex: 1, minWidth: 0, height: metrics.touchTarget },
  touchArea: { flex: 1 },
  drawing: { flex: 1, justifyContent: "center", pointerEvents: "none" },
  track: { height: TRACK, borderRadius: TRACK / 2, overflow: "hidden" },
  fill: { height: "100%" },
  rail: {
    position: "absolute",
    left: 0,
    right: THUMB,
    top: (metrics.touchTarget - THUMB) / 2,
    height: THUMB,
  },
  thumb: {
    position: "absolute",
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: "#ffffff",
    boxShadow: "0 1px 4px rgba(0, 0, 0, 0.45)",
  },
  value: { minWidth: 52, alignItems: "flex-end" },
  valueText: { fontVariant: ["tabular-nums"] },
});
