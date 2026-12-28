import { Platform, useWindowDimensions } from "react-native";
import { metrics } from "../theme";

export interface Layout {
  isWide: boolean;
  hasSidebar: boolean;
  gap: number;
}

export function useLayout(): Layout {
  const isWide = useWindowDimensions().width >= metrics.wideBreakpoint;
  return {
    isWide,
    hasSidebar: isWide && Platform.OS !== "ios",
    gap: isWide ? metrics.gap : metrics.mobileGap,
  };
}
