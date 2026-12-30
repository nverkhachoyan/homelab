import type { RefObject } from "react";
import type { ViewInstance } from "react-native";

export interface WheelHandlers {
  /** Moves by a distance in pixels. */
  onPan(distance: number): void;
  /** Zooms by a factor. */
  onZoom(factor: number): void;
}

/** Only browsers have wheels and touchpads. */
export function useWheel(_target: RefObject<ViewInstance | null>, _handlers: WheelHandlers): void {}
