import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

export const MAX_ZOOM = 5;
export const DOUBLE_TAP_ZOOM = 2.5;

export interface ZoomableProps {
  onTap(): void;
  children: ReactNode;
}

/** Pinch or double tap to look closer, then drag to look around. */
export function Zoomable({ onTap, children }: ZoomableProps) {
  const { width, height } = useWindowDimensions();
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const from = useSharedValue({ scale: 1, x: 0, y: 0 });

  const place = (nextScale: number, nextX: number, nextY: number, animated: boolean) => {
    "worklet";
    const zoom = Math.min(Math.max(nextScale, 1), MAX_ZOOM);
    const limitX = (width * (zoom - 1)) / 2;
    const limitY = (height * (zoom - 1)) / 2;
    const toX = Math.min(Math.max(nextX, -limitX), limitX);
    const toY = Math.min(Math.max(nextY, -limitY), limitY);
    scale.value = animated ? withTiming(zoom) : zoom;
    x.value = animated ? withTiming(toX) : toX;
    y.value = animated ? withTiming(toY) : toY;
  };
  const remember = () => {
    "worklet";
    from.value = { scale: scale.value, x: x.value, y: y.value };
  };

  const pinch = Gesture.Pinch()
    .onStart(remember)
    .onUpdate(({ scale: factor, focalX, focalY }) => {
      const start = from.value;
      const zoom = Math.min(Math.max(start.scale * factor, 1), MAX_ZOOM);
      const ratio = zoom / start.scale;
      const [fx, fy] = [focalX - width / 2, focalY - height / 2];
      place(zoom, fx - (fx - start.x) * ratio, fy - (fy - start.y) * ratio, false);
    });
  const pan = Gesture.Pan()
    .maxPointers(1)
    .onStart(remember)
    .onUpdate(({ translationX, translationY }) => {
      const start = from.value;
      place(start.scale, start.x + translationX, start.y + translationY, false);
    });
  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((event) => {
      if (scale.value > 1) {
        place(1, 0, 0, true);
        return;
      }
      const ratio = 1 - DOUBLE_TAP_ZOOM;
      place(DOUBLE_TAP_ZOOM, (event.x - width / 2) * ratio, (event.y - height / 2) * ratio, true);
    });
  const tap = Gesture.Tap().runOnJS(true).onEnd(onTap);
  const gesture = Gesture.Race(Gesture.Simultaneous(pinch, pan), Gesture.Exclusive(doubleTap, tap));

  const zoomed = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    // Modals are outside of the root view that the app has.
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={gesture}>
        <Animated.View style={StyleSheet.absoluteFill}>
          <Animated.View style={[StyleSheet.absoluteFill, zoomed]}>{children}</Animated.View>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
