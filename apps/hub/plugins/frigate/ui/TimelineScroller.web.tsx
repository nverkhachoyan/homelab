import { type CSSProperties, useEffect, useImperativeHandle, useRef } from "react";
import type { ScrollerProps } from "./scroller";

/** How far a mouse can move while it still counts as a click. */
const CLICK_SLOP = 4;
/** Browsers do not say when a wheel or a touchpad has stopped. */
const IDLE_MS = 180;

const VIEWPORT: CSSProperties = {
  overflowX: "scroll",
  overflowY: "hidden",
  scrollbarWidth: "none",
  cursor: "grab",
  touchAction: "pan-x",
  overscrollBehaviorX: "contain",
  userSelect: "none",
};

/** Scrolls its content below a fixed point in the middle, also by dragging with a mouse. */
export function TimelineScroller({
  ref,
  width,
  contentWidth,
  height,
  initial,
  children,
  ...callbacks
}: ScrollerProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const latest = useRef(callbacks);
  latest.current = callbacks;
  /** Where the last move of ours ended, to tell it from the ones people make. */
  const placed = useRef(initial);
  const drag = useRef<{ x: number; from: number; moved: boolean } | null>(null);
  const scrubbing = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);

  useImperativeHandle(
    ref,
    () => ({
      moveTo: (x) => {
        if (scrubbing.current || !viewport.current) return;
        viewport.current.scrollLeft = x;
        placed.current = viewport.current.scrollLeft;
      },
    }),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the first position is only for the start
  useEffect(() => {
    if (!viewport.current) return;
    viewport.current.scrollLeft = placed.current;
    placed.current = viewport.current.scrollLeft;
    return () => clearTimeout(idle.current);
  }, [width]);

  const waitForEnd = () => {
    clearTimeout(idle.current);
    idle.current = setTimeout(() => {
      if (drag.current) {
        waitForEnd();
        return;
      }
      if (!scrubbing.current || !viewport.current) return;
      scrubbing.current = false;
      placed.current = viewport.current.scrollLeft;
      latest.current.onScrubEnd(placed.current);
    }, IDLE_MS);
  };

  const onScroll = () => {
    const x = viewport.current?.scrollLeft ?? 0;
    if (!scrubbing.current) {
      if (Math.abs(x - placed.current) < 1) return;
      scrubbing.current = true;
      latest.current.onScrubStart();
    }
    latest.current.onScrub(x);
    waitForEnd();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the slider around this is the control
    // biome-ignore lint/a11y/useKeyWithClickEvents: the slider around this takes the keys
    <div
      ref={viewport}
      onScroll={onScroll}
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          x: event.clientX,
          from: event.currentTarget.scrollLeft,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start) return;
        const distance = event.clientX - start.x;
        if (Math.abs(distance) > CLICK_SLOP) start.moved = true;
        if (start.moved) event.currentTarget.scrollLeft = start.from - distance;
      }}
      onPointerUp={() => {
        // The click that follows still needs to know whether this was a drag.
        const moved = drag.current?.moved ?? false;
        drag.current = null;
        if (moved && viewport.current) {
          viewport.current.dataset.dragged = "true";
        }
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onClick={(event) => {
        const { dataset } = event.currentTarget;
        if (dataset.dragged) {
          delete dataset.dragged;
          return;
        }
        const box = event.currentTarget.getBoundingClientRect();
        latest.current.onTap(
          event.clientX - box.left + event.currentTarget.scrollLeft - width / 2,
          event.clientY - box.top,
        );
      }}
      style={{ ...VIEWPORT, height }}
    >
      <div style={{ position: "relative", width: contentWidth + width, height }}>
        <div style={{ position: "absolute", left: width / 2, width: contentWidth, height }}>
          {children}
        </div>
      </div>
    </div>
  );
}
