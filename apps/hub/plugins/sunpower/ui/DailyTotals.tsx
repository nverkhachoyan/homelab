import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Rect } from "react-native-svg";
import { Text, useTheme } from "../../../client/sdk";
import { pickTicks } from "../chart.js";
import type { SolarHistoryDay } from "../types.js";
import { formatDay, formatKwh } from "./format";
import { CHART_HEIGHT, ScrubSurface } from "./ScrubSurface";

const MIN_SLOTS = 7;
const MAX_LABELED_DAYS = 14;
const LONG_RANGE_TICKS = 4;

function describeDay({ kwh, consumedKwh, complete }: SolarHistoryDay): string {
  const parts = [`${formatKwh(kwh)} produced`];
  if (consumedKwh !== undefined) parts.push(`${formatKwh(consumedKwh)} used`);
  if (!complete) parts.push("Partial");
  return parts.join(" · ");
}

interface BarLabelsProps {
  days: SolarHistoryDay[];
  slots: number;
  selected: string | null;
  format(day: SolarHistoryDay): string;
}

function BarLabels({ days, slots, selected, format }: BarLabelsProps) {
  return (
    <View style={styles.labels}>
      {days.map((day) => (
        <Text
          key={day.date}
          color={day.date === selected ? "text" : "muted"}
          size={10}
          weight={day.date === selected ? "600" : "400"}
          numberOfLines={1}
          style={[styles.label, { width: `${100 / slots}%` }]}
        >
          {format(day)}
        </Text>
      ))}
    </View>
  );
}

export function DailyTotals({ days }: { days: SolarHistoryDay[] }) {
  const { colors } = useTheme();
  const [selected, setSelected] = useState<string | null>(null);

  if (days.length === 0) {
    return (
      <Text color="muted" size={13}>
        No daily totals yet.
      </Text>
    );
  }

  const slots = Math.max(days.length, MIN_SLOTS);
  const max = Math.max(...days.map(({ kwh }) => kwh));
  const active = days.find(({ date }) => date === selected);
  const isLabeled = days.length <= MAX_LABELED_DAYS;
  const range = `${formatDay(days[0].date)} – ${formatDay(days[days.length - 1].date)}`;

  const draw = (width: number) => {
    const slot = width / slots;
    const barWidth = slot * 0.7;
    return (
      <Svg width={width} height={CHART_HEIGHT}>
        {days.map(({ date, kwh, complete }, index) => {
          const height = max > 0 ? Math.max(1, (kwh / max) * CHART_HEIGHT) : 1;
          const opacity = active ? (date === active.date ? 1 : 0.4) : complete ? 0.85 : 0.4;
          return (
            <Rect
              key={date}
              x={index * slot + (slot - barWidth) / 2}
              y={CHART_HEIGHT - height}
              width={barWidth}
              height={height}
              rx={Math.min(2, barWidth / 3)}
              fill={colors.accent}
              fillOpacity={opacity}
            />
          );
        })}
      </Svg>
    );
  };

  return (
    <View style={styles.chart}>
      <View style={styles.head}>
        <Text
          color={active ? "text" : "muted"}
          size={12}
          weight={active ? "500" : "400"}
          style={styles.readout}
        >
          {active ? describeDay(active) : "Produced per day (kWh)"}
        </Text>
        <Text color={active ? "text" : "muted"} size={12}>
          {active ? formatDay(active.date) : range}
        </Text>
      </View>
      {isLabeled && (
        <BarLabels
          days={days}
          slots={slots}
          selected={selected}
          format={({ kwh }) => String(Math.round(kwh))}
        />
      )}
      <ScrubSurface
        label={`Daily solar energy, ${range}, up to ${formatKwh(max)} a day`}
        selected={selected}
        pick={(ratio) => days[Math.min(slots - 1, Math.floor(ratio * slots))]?.date ?? null}
        onSelect={setSelected}
      >
        {draw}
      </ScrubSurface>
      <View style={[styles.axis, { borderColor: colors.border }]}>
        {isLabeled ? (
          <BarLabels
            days={days}
            slots={slots}
            selected={selected}
            format={({ date }) => String(Number(date.slice(-2)))}
          />
        ) : (
          <View style={styles.ticks}>
            {pickTicks(days, LONG_RANGE_TICKS).map(({ date }) => (
              <Text key={date} color="muted" size={11}>
                {formatDay(date)}
              </Text>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: 6 },
  head: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  readout: { flexShrink: 1 },
  labels: { flexDirection: "row" },
  label: { textAlign: "center", fontVariant: ["tabular-nums"] },
  axis: { borderTopWidth: 1, paddingTop: 4 },
  ticks: { flexDirection: "row", justifyContent: "space-between" },
});
