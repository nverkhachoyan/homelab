import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { haptics, metrics, Text, useTheme } from "../../../client/sdk";
import type { RecordedDay } from "../types.js";
import { dayFrom, longDayLabel } from "./history";
import {
  addMonths,
  compareMonths,
  describeRecorded,
  hourSpans,
  monthLabel,
  monthOf,
  weeksOf,
} from "./month";
import { RoundButton } from "./RoundButton";

const HOURS = 24;

interface CalendarProps {
  value: string;
  today: string;
  /** Null while it is unknown which days have video. */
  recorded: RecordedDay[] | null;
  onChange(key: string): void;
}

/** A month in which a bar below every day shows when there is video. */
export function Calendar({ value, today, recorded, onChange }: CalendarProps) {
  const [month, setMonth] = useState(() => monthOf(value));
  const oldest = recorded?.[0]?.day;
  const byKey = new Map(recorded?.map((day) => [day.day, day]));
  const canGoBack = !oldest || compareMonths(month, monthOf(oldest)) > 0;
  const canGoOn = compareMonths(month, monthOf(today)) < 0;
  const weekdays = weeksOf({ year: 2026, month: 1 })[0];
  return (
    <View style={styles.calendar}>
      <View style={styles.header}>
        <RoundButton
          icon={ChevronLeft}
          label="Previous month"
          disabled={!canGoBack}
          onPress={() => setMonth(addMonths(month, -1))}
        />
        <Text role="heading" aria-level={3} size={16} weight="600" style={styles.month}>
          {monthLabel(month)}
        </Text>
        <RoundButton
          icon={ChevronRight}
          label="Next month"
          disabled={!canGoOn}
          onPress={() => setMonth(addMonths(month, 1))}
        />
      </View>
      <View aria-hidden style={styles.week}>
        {weekdays.map((key) => (
          <Text
            key={key}
            size={11.5}
            color="muted"
            weight="500"
            maxFontSizeMultiplier={1.3}
            style={styles.weekday}
          >
            {key && new Date(dayFrom(key, 0).start).toLocaleDateString([], { weekday: "short" })}
          </Text>
        ))}
      </View>
      {weeksOf(month).map((week, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: weeks stay in their order
        <View key={index} style={styles.week}>
          {week.map((key, weekday) =>
            key ? (
              <CalendarDay
                key={key}
                day={key}
                recorded={byKey.get(key)}
                isKnown={recorded !== null}
                isToday={key === today}
                selected={key === value}
                disabled={key > today}
                onPress={() => onChange(key)}
              />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: weekdays stay in their order
              <View key={`empty-${weekday}`} style={styles.cell} />
            ),
          )}
        </View>
      ))}
      <Legend />
    </View>
  );
}

interface CalendarDayProps {
  day: string;
  recorded: RecordedDay | undefined;
  isKnown: boolean;
  isToday: boolean;
  selected: boolean;
  disabled: boolean;
  onPress(): void;
}

function CalendarDay({
  day,
  recorded,
  isKnown,
  isToday,
  selected,
  disabled,
  onPress,
}: CalendarDayProps) {
  const { colors } = useTheme();
  const hasVideo = recorded !== undefined;
  const contents = isKnown && !disabled ? `, ${describeRecorded(day, recorded)}` : "";
  return (
    <Pressable
      role="button"
      aria-label={`${longDayLabel(dayFrom(day, Date.now()))}${contents}`}
      aria-pressed={selected}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.cell,
        styles.day,
        {
          backgroundColor: selected ? colors.accentStrong : "transparent",
          borderColor: isToday && !selected ? colors.borderStrong : "transparent",
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <Text
        size={16}
        weight={hasVideo ? "600" : "400"}
        color={disabled || (isKnown && !hasVideo) ? "muted" : "text"}
        maxFontSizeMultiplier={1.4}
        style={[
          styles.number,
          selected && styles.selected,
          (disabled || (isKnown && !hasVideo)) && !selected && styles.faint,
        ]}
      >
        {Number(day.slice(-2))}
      </Text>
      <View style={styles.bar}>
        {recorded && <HourBar recorded={recorded} selected={selected} />}
      </View>
    </Pressable>
  );
}

function HourBar({ recorded, selected }: { recorded: RecordedDay; selected: boolean }) {
  const { colors } = useTheme();
  const track = selected ? "rgba(255, 255, 255, 0.3)" : colors.surface2;
  const video = selected ? "rgba(255, 255, 255, 0.65)" : colors.borderStrong;
  const activity = selected ? "#ffffff" : colors.accent;
  return (
    <View style={[styles.hours, { backgroundColor: track }]}>
      {hourSpans(recorded).map(({ from, to, active }) => (
        <View
          key={from}
          style={[
            styles.hour,
            {
              left: `${(from / HOURS) * 100}%`,
              width: `${((to - from) / HOURS) * 100}%`,
              backgroundColor: active ? activity : video,
            },
          ]}
        />
      ))}
    </View>
  );
}

function Legend() {
  const { colors } = useTheme();
  const entries = [
    { label: "Video", color: colors.borderStrong },
    { label: "Video with activity", color: colors.accent },
  ];
  return (
    <View style={styles.legend}>
      {entries.map(({ label, color }) => (
        <View key={label} style={styles.entry}>
          <View style={[styles.swatch, { backgroundColor: color }]} />
          <Text size={12.5} color="muted">
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  calendar: { gap: 4 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  month: { flexShrink: 1, textAlign: "center" },
  week: { flexDirection: "row", gap: 2 },
  weekday: { flex: 1, textAlign: "center", paddingVertical: 6 },
  cell: { flex: 1, minHeight: 52 },
  day: {
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1.5,
    borderRadius: metrics.controlRadius,
    borderCurve: "continuous",
  },
  number: { fontVariant: ["tabular-nums"] },
  selected: { color: "#ffffff" },
  faint: { opacity: 0.55 },
  bar: { alignSelf: "stretch", height: 5, paddingHorizontal: 6 },
  hours: { flex: 1, overflow: "hidden", borderRadius: 2.5 },
  hour: { position: "absolute", top: 0, bottom: 0 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 16, paddingTop: 10, paddingLeft: 6 },
  entry: { flexDirection: "row", alignItems: "center", gap: 7 },
  swatch: { width: 18, height: 5, borderRadius: 2.5 },
});
