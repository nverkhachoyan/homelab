import { FONT_FAMILY, metrics, useTheme } from "../../../client/sdk";
import type { ClockTime, TimePickerProps } from "./TimePicker";

export type { ClockTime };

const pad = (value: number) => String(value).padStart(2, "0");

/** The browser's own way to choose a time. */
export function TimePicker({ value: { hours, minutes }, onChange }: TimePickerProps) {
  const { colors, scheme } = useTheme();
  return (
    <input
      type="time"
      aria-label="Time"
      defaultValue={`${pad(hours)}:${pad(minutes)}`}
      onChange={({ currentTarget }) => {
        const [nextHours, nextMinutes] = currentTarget.value.split(":").map(Number);
        if (Number.isInteger(nextHours) && Number.isInteger(nextMinutes)) {
          onChange({ hours: nextHours, minutes: nextMinutes });
        }
      }}
      style={{
        width: "100%",
        minHeight: 52,
        padding: "0 14px",
        fontSize: 20,
        fontFamily: FONT_FAMILY,
        color: colors.text,
        backgroundColor: colors.surface2,
        border: `1px solid ${colors.borderStrong}`,
        borderRadius: metrics.controlRadius,
        boxSizing: "border-box",
        colorScheme: scheme,
      }}
    />
  );
}
