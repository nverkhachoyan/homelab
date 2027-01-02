import { FullWindowOverlay } from "react-native-screens";
import type { OverlayProps } from "./Overlay";

/** An overlay window, as a `Modal` does not appear while a sheet is already up. */
export function Overlay({ children }: OverlayProps) {
  return <FullWindowOverlay>{children}</FullWindowOverlay>;
}
