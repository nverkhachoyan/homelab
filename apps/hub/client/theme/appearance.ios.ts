import { StyleSheet } from "react-native";
import { metrics as shared } from "./tokens";

export { iosFontSize as fontSize, iosPalettes as palettes } from "./ios";

export const separatorWidth = StyleSheet.hairlineWidth;

export const metrics = {
  ...shared,
  radius: 22,
  controlRadius: 12,
  mobileGap: 16,
};
