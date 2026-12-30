import { type RefObject, useEffect, useRef } from "react";
import type { ViewInstance } from "react-native";
import type { WheelHandlers } from "./useWheel";

const ZOOM_SPEED = 0.01;

/** Scrolls sideways with a touchpad or a wheel, and zooms with a pinch or with Ctrl held down. */
export function useWheel(target: RefObject<ViewInstance | null>, handlers: WheelHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const element = target.current as unknown as HTMLElement | null;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const { deltaX, deltaY, ctrlKey, metaKey, shiftKey } = event;
      if (ctrlKey || metaKey) {
        event.preventDefault();
        latest.current.onZoom(Math.exp(-deltaY * ZOOM_SPEED));
        return;
      }
      const sideways = shiftKey && deltaX === 0 ? deltaY : deltaX;
      // Anything else scrolls the page.
      if (Math.abs(sideways) <= Math.abs(shiftKey ? 0 : deltaY)) return;
      event.preventDefault();
      latest.current.onPan(sideways);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [target]);
}
