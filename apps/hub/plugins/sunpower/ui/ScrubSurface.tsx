import { type ReactNode, useRef, useState } from "react";
import {
  type GestureResponderEvent,
  Platform,
  type PointerEvent,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { haptics } from "../../../client/sdk";

export const CHART_HEIGHT = 104;

interface ScrubSurfaceProps {
  label: string;
  selected: string | null;
  /** Names the item at a position between 0 (left) and 1 (right). */
  pick(ratio: number): string | null;
  onSelect(key: string | null): void;
  children(width: number): ReactNode;
}

/**
 * Selects chart items by hovering, dragging or tapping. A touch leaves its item selected, and
 * tapping that item again clears it.
 */
export function ScrubSurface({ label, selected, pick, onSelect, children }: ScrubSurfaceProps) {
  const [width, setWidth] = useState(0);
  const hovering = useRef(false);
  const touch = useRef({ before: selected, moved: false });

  const selectAt = (x: number) => {
    if (width <= 0) return;
    const key = pick(Math.max(0, Math.min(1, x / width)));
    if (key !== touch.current.before) touch.current.moved = true;
    if (key !== selected) haptics.selection();
    onSelect(key);
  };
  const selectTouched = (event: GestureResponderEvent) => selectAt(event.nativeEvent.locationX);

  return (
    <View
      role="img"
      aria-label={label}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(event) => {
        touch.current = { before: selected, moved: false };
        selectTouched(event);
      }}
      onResponderMove={selectTouched}
      onResponderRelease={() => {
        if (!hovering.current && !touch.current.moved) onSelect(null);
      }}
      onResponderTerminate={() => onSelect(touch.current.before)}
      onPointerMove={({ nativeEvent }: PointerEvent) => {
        if (nativeEvent.pointerType !== "mouse") return;
        hovering.current = true;
        selectAt(nativeEvent.offsetX);
      }}
      onPointerLeave={({ nativeEvent }: PointerEvent) => {
        if (nativeEvent.pointerType !== "mouse") return;
        hovering.current = false;
        onSelect(null);
      }}
      style={[styles.surface, Platform.OS === "web" && WEB_SURFACE]}
    >
      <View style={styles.drawing}>{width > 0 && children(width)}</View>
    </View>
  );
}

// Lets browsers scroll the page vertically while horizontal drags reach the chart.
const WEB_SURFACE = { touchAction: "pan-y", cursor: "crosshair" } as ViewStyle;

const styles = StyleSheet.create({
  surface: { height: CHART_HEIGHT },
  drawing: { height: CHART_HEIGHT, pointerEvents: "none" },
});
