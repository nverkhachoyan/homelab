import { useWindowDimensions } from "react-native";
import { metrics } from "../theme";

export interface Layout {
  isWide: boolean;
  gap: number;
}

export function useLayout(): Layout {
  const isWide = useWindowDimensions().width >= metrics.wideBreakpoint;
  return { isWide, gap: isWide ? metrics.gap : metrics.mobileGap };
}
