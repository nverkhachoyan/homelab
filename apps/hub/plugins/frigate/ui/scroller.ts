import type { ReactNode, Ref } from "react";

export interface ScrollerHandle {
  /** Moves a point of the content to the middle, unless a finger holds it. */
  moveTo(x: number, animated?: boolean): void;
}

/** All positions are points of the content, measured from its start. */
export interface ScrollerProps {
  ref?: Ref<ScrollerHandle>;
  /** The room that is visible at once. */
  width: number;
  contentWidth: number;
  height: number;
  /** What is in the middle at first. */
  initial: number;
  onScrubStart(): void;
  onScrub(x: number): void;
  onScrubEnd(x: number): void;
  onTap(x: number, y: number): void;
  children: ReactNode;
}
