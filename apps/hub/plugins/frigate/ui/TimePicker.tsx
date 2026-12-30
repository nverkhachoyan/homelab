import DateTimePicker from "@expo/ui/community/datetime-picker";
import { useState } from "react";
import { useTheme } from "../../../client/sdk";

export interface ClockTime {
  hours: number;
  minutes: number;
}

export interface TimePickerProps {
  value: ClockTime;
  onChange(value: ClockTime): void;
}

/** The platform's own way to choose a time. */
export function TimePicker({ value: { hours, minutes }, onChange }: TimePickerProps) {
  const { colors, scheme } = useTheme();
  // Android keeps what is typed to itself, and starts over whenever this changes.
  const [value] = useState(() => new Date(2000, 0, 1, hours, minutes));
  return (
    <DateTimePicker
      mode="time"
      display="spinner"
      presentation="inline"
      value={value}
      accentColor={colors.accentStrong}
      themeVariant={scheme}
      onValueChange={(_, date) => onChange({ hours: date.getHours(), minutes: date.getMinutes() })}
    />
  );
}
