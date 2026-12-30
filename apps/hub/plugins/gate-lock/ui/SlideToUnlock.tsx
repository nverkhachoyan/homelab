import { ChevronRight, LockOpen } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import {
  Animated,
  type GestureResponderEvent,
  Platform,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { Button, haptics, Icon, Text, useTheme } from "../../../client/sdk";

const HEIGHT = 56;
const PADDING = 4;
const THUMB = HEIGHT - 2 * PADDING;
/** Letting go before this point does nothing. */
const FAR_ENOUGH = 0.92;
const DRAG_SLOP = 4;
const CONFIRM_TIMEOUT_MS = 10_000;

interface SlideToUnlockProps {
  name: string;
  onUnlock(): void;
}

/** Takes a deliberate drag across the whole track. A tap does nothing. */
export function SlideToUnlock({ name, onUnlock }: SlideToUnlockProps) {
  const [confirming, setConfirming] = useState(false);

  // An open question must not turn a later stray tap into an unlock.
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  if (!confirming) {
    return <Slider name={name} onUnlock={onUnlock} onAskToConfirm={() => setConfirming(true)} />;
  }
  return (
    <View role="alert" style={styles.confirm}>
      <Text size={13.5} weight="600" style={styles.question}>
        Unlock the {name.toLowerCase()}?
      </Text>
      <Button onPress={() => setConfirming(false)}>Cancel</Button>
      <Button
        variant="primary"
        onPress={() => {
          setConfirming(false);
          onUnlock();
        }}
      >
        Unlock
      </Button>
    </View>
  );
}

interface SliderProps extends SlideToUnlockProps {
  /** For screen readers and keyboards, which cannot drag. */
  onAskToConfirm(): void;
}

function Slider({ name, onUnlock, onAskToConfirm }: SliderProps) {
  const { colors } = useTheme();
  const offset = useRef(new Animated.Value(0)).current;
  const width = useRef(0);
  const start = useRef({ x: 0, y: 0 });
  const progress = useRef(0);
  const spoiled = useRef(false);

  const moveTo = (next: number) => {
    if (next >= FAR_ENOUGH && progress.current < FAR_ENOUGH) haptics.tap();
    progress.current = next;
    offset.setValue(next * range());
  };
  const range = () => Math.max(width.current - THUMB - 2 * PADDING, 1);
  const goBack = () => {
    progress.current = 0;
    Animated.spring(offset, {
      toValue: 0,
      bounciness: 0,
      useNativeDriver: Platform.OS !== "web",
    }).start();
  };
  const drag = ({ nativeEvent }: GestureResponderEvent) => {
    if (spoiled.current) return;
    // The position may be that of another finger, which has not come along the track.
    if (nativeEvent.touches.length > 1) {
      spoiled.current = true;
      goBack();
      return;
    }
    moveTo(Math.min(Math.max((nativeEvent.pageX - start.current.x) / range(), 0), 1));
  };

  return (
    <View
      accessible
      role="button"
      aria-label={`Unlock the ${name.toLowerCase()}`}
      accessibilityHint="Asks you to confirm"
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={onAskToConfirm}
      // VoiceOver only sends this one for a double tap.
      onAccessibilityTap={onAskToConfirm}
      {...webProps(onAskToConfirm)}
      onLayout={({ nativeEvent }) => {
        width.current = nativeEvent.layout.width;
      }}
      style={[styles.track, { backgroundColor: colors.surface2 }]}
    >
      <View style={styles.label}>
        <Text color="textSecondary" size={13.5} weight="600" maxFontSizeMultiplier={1.4}>
          Slide to unlock
        </Text>
        <Icon icon={ChevronRight} size={12} color={colors.muted} />
      </View>
      {/* The inner view gives way to scrolling. The outer one takes over once the finger moves
          sideways, and then keeps the page still. */}
      <Animated.View
        onStartShouldSetResponderCapture={({ nativeEvent }) => {
          start.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
          return false;
        }}
        onMoveShouldSetResponder={({ nativeEvent }) => {
          const dx = Math.abs(nativeEvent.pageX - start.current.x);
          return dx > DRAG_SLOP && dx > Math.abs(nativeEvent.pageY - start.current.y);
        }}
        onResponderGrant={() => {
          spoiled.current = false;
          return true;
        }}
        onResponderStart={drag}
        onResponderMove={drag}
        onResponderRelease={() => {
          if (!spoiled.current && progress.current >= FAR_ENOUGH) onUnlock();
          goBack();
        }}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={goBack}
        style={[
          styles.thumb,
          { backgroundColor: colors.accentStrong, transform: [{ translateX: offset }] },
          Platform.OS === "web" && WEB_THUMB,
        ]}
      >
        <View onStartShouldSetResponder={() => true} style={styles.grip}>
          <Icon icon={LockOpen} size={19} color="#ffffff" />
        </View>
      </Animated.View>
    </View>
  );
}

function webProps(onActivate: () => void) {
  if (Platform.OS !== "web") return {};
  return {
    tabIndex: 0,
    onKeyDown: (event: { key: string; preventDefault(): void }) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onActivate();
    },
    // Screen readers click without a pointer, which counts as no clicks at all.
    onClick: ({ detail }: { detail: number }) => {
      if (detail === 0) onActivate();
    },
  } as object;
}

const WEB_THUMB = { touchAction: "none", cursor: "grab", userSelect: "none" } as ViewStyle;

const styles = StyleSheet.create({
  track: {
    height: HEIGHT,
    padding: PADDING,
    borderRadius: HEIGHT / 2,
    justifyContent: "center",
  },
  label: {
    position: "absolute",
    left: THUMB + PADDING,
    right: PADDING,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    pointerEvents: "none",
  },
  thumb: { width: THUMB, height: THUMB, borderRadius: THUMB / 2 },
  grip: { flex: 1, alignItems: "center", justifyContent: "center" },
  confirm: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: HEIGHT },
  question: { flex: 1 },
});
