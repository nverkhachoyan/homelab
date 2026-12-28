import type { ThemeColors } from "../../../client/sdk";
import type { FeedEvent } from "./events";
import { kindOf } from "./history.ts";

export function eventColor({ label }: Pick<FeedEvent, "label">, colors: ThemeColors): string {
  switch (kindOf(label)) {
    case "doorbell":
      return colors.warn;
    case "person":
      return colors.accent;
    case "animal":
      return colors.ok;
    default:
      return colors.muted;
  }
}
