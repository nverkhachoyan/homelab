import { useImperativeHandle, useRef } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  View,
} from "react-native";
import type { ScrollerProps } from "./scroller";

/** Without momentum, a lifted finger is the end. With it, the glide has to start by then. */
const GLIDE_MS = 60;

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;
const positionOf = ({ nativeEvent }: ScrollEvent) => nativeEvent.contentOffset.x;

/** Scrolls its content below a fixed point in the middle. */
export function TimelineScroller({
  ref,
  width,
  contentWidth,
  height,
  initial,
  onScrubStart,
  onScrub,
  onScrubEnd,
  onTap,
  children,
}: ScrollerProps) {
  const scroller = useRef<ScrollViewInstance>(null);
  const scrubbing = useRef(false);
  const lifted = useRef<ReturnType<typeof setTimeout> | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      moveTo: (x, animated = false) => {
        if (!scrubbing.current) scroller.current?.scrollTo({ x, animated });
      },
    }),
    [],
  );

  const hold = () => {
    if (lifted.current) clearTimeout(lifted.current);
    lifted.current = null;
  };
  const finish = (x: number) => {
    hold();
    if (!scrubbing.current) return;
    scrubbing.current = false;
    onScrubEnd(Math.min(Math.max(x, 0), contentWidth));
  };

  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      scrollsToTop={false}
      decelerationRate="fast"
      overScrollMode="never"
      scrollEventThrottle={16}
      contentOffset={{ x: initial, y: 0 }}
      onScrollBeginDrag={() => {
        hold();
        if (scrubbing.current) return;
        scrubbing.current = true;
        onScrubStart();
      }}
      onScroll={(event) => {
        if (scrubbing.current) {
          onScrub(Math.min(Math.max(positionOf(event), 0), contentWidth));
        }
      }}
      onScrollEndDrag={(event) => {
        const x = positionOf(event);
        hold();
        lifted.current = setTimeout(() => finish(x), GLIDE_MS);
      }}
      onMomentumScrollBegin={hold}
      onMomentumScrollEnd={(event) => finish(positionOf(event))}
      style={{ height }}
    >
      <Pressable
        accessible={false}
        onPress={({ nativeEvent }) =>
          onTap(nativeEvent.locationX - width / 2, nativeEvent.locationY)
        }
        style={{ width: contentWidth + width, height }}
      >
        <View
          pointerEvents="none"
          style={{ position: "absolute", left: width / 2, width: contentWidth, height }}
        >
          {children}
        </View>
      </Pressable>
    </ScrollView>
  );
}
