import { type ReactNode, useEffect, useRef } from "react";
import { Animated, Easing, Platform } from "react-native";
import { useReducedMotion } from "../hooks/useReducedMotion";

export function Spin({ active, children }: { active: boolean; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const turn = useRef(new Animated.Value(0)).current;
  const spinning = active && !reducedMotion;

  useEffect(() => {
    if (!spinning) return;
    const animation = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    animation.start();
    return () => {
      animation.stop();
      turn.setValue(0);
    };
  }, [spinning, turn]);

  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>;
}
