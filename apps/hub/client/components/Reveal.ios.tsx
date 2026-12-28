import type { ReactNode } from "react";
import Animated, { Easing, FadeInUp, ReduceMotion } from "react-native-reanimated";

const entering = FadeInUp.duration(220)
  .easing(Easing.bezier(0.23, 1, 0.32, 1))
  .withInitialValues({ opacity: 0, transform: [{ translateY: -8 }] })
  .reduceMotion(ReduceMotion.System);

export function Reveal({ children }: { children: ReactNode }) {
  return <Animated.View entering={entering}>{children}</Animated.View>;
}
