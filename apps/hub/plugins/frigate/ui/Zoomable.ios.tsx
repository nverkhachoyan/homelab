import { useRef } from "react";
import {
  type GestureResponderEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
} from "react-native";
import type { ZoomableProps } from "./Zoomable";

const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_MS = 280;

export function Zoomable({ onTap, children }: ZoomableProps) {
  const scroller = useRef<ScrollViewInstance>(null);
  const size = useRef({ width: 1, height: 1 });
  const isZoomed = useRef(false);
  const firstTap = useRef<ReturnType<typeof setTimeout> | null>(null);

  const zoomTo = ({ nativeEvent }: GestureResponderEvent) => {
    const { width, height } = size.current;
    const scale = isZoomed.current ? 1 : DOUBLE_TAP_ZOOM;
    const [w, h] = [width / scale, height / scale];
    scroller.current?.scrollResponderZoomTo({
      x: scale === 1 ? 0 : nativeEvent.locationX - w / 2,
      y: scale === 1 ? 0 : nativeEvent.locationY - h / 2,
      width: w,
      height: h,
      animated: true,
    });
  };

  const onPress = (event: GestureResponderEvent) => {
    if (firstTap.current) {
      clearTimeout(firstTap.current);
      firstTap.current = null;
      zoomTo(event);
      return;
    }
    firstTap.current = setTimeout(() => {
      firstTap.current = null;
      onTap();
    }, DOUBLE_TAP_MS);
  };

  return (
    <ScrollView
      ref={scroller}
      centerContent
      minimumZoomScale={1}
      maximumZoomScale={MAX_ZOOM}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      scrollEventThrottle={16}
      onScroll={({ nativeEvent }) => {
        isZoomed.current = (nativeEvent.zoomScale ?? 1) > 1.01;
      }}
      onLayout={({ nativeEvent }) => {
        size.current = nativeEvent.layout;
      }}
      style={StyleSheet.absoluteFill}
      contentContainerStyle={styles.content}
    >
      <Pressable accessible={false} onPress={onPress} style={styles.content}>
        {children}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { flex: 1 } });
