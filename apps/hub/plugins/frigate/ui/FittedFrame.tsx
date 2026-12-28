import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { DEFAULT_ASPECT } from "./Frame";

interface FittedFrameProps {
  aspectRatio: number | null;
  /** How much of the window's height the picture may take. */
  maxHeightShare: number;
  children: ReactNode;
}

/** As wide as it can be without pushing everything else off the screen. */
export function FittedFrame({ aspectRatio, maxHeightShare, children }: FittedFrameProps) {
  const { height } = useWindowDimensions();
  const ratio = aspectRatio ?? DEFAULT_ASPECT;
  const maxHeight = height * maxHeightShare;
  return (
    <View style={styles.stage}>
      <View style={{ width: "100%", maxWidth: maxHeight * ratio, maxHeight, aspectRatio: ratio }}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { alignItems: "center", overflow: "hidden", backgroundColor: "#000000" },
});
