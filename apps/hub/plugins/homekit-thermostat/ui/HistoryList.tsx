import { StyleSheet, View } from "react-native";
import {
  formatRunTime,
  formatWhen,
  separatorWidth,
  Text,
  usePolling,
  useTheme,
} from "../../../client/sdk";
import type { HvacAction, ThermostatEvent } from "../types.js";
import { getHistory } from "./api";

const REFRESH_MS = 15_000;

const ACTION_LABELS: Record<HvacAction, string> = {
  idle: "Idle",
  heating: "Heating",
  cooling: "Cooling",
};

function describeEvent(event: ThermostatEvent): { text: string; detail: string } {
  if (event.kind === "action") {
    const room = event.currentTempF === null ? "" : `Room ${event.currentTempF}°`;
    if (event.to !== "idle") return { text: `${ACTION_LABELS[event.to]} started`, detail: room };
    const duration = event.ranSeconds === null ? "" : ` after ${formatRunTime(event.ranSeconds)}`;
    return { text: `${ACTION_LABELS[event.from]} stopped${duration}`, detail: room };
  }
  const detail = event.source === "hub" ? "From the app" : "At the thermostat";
  return event.kind === "mode"
    ? { text: event.to === "off" ? "Turned off" : `Set to ${event.to}`, detail }
    : { text: `Set from ${event.from}° to ${event.to}°`, detail };
}

function EventRow({ event }: { event: ThermostatEvent }) {
  const { colors } = useTheme();
  const { text, detail } = describeEvent(event);
  return (
    <View style={[styles.row, { borderColor: colors.border }]}>
      <Text color="muted" size={12} style={styles.time}>
        {formatWhen(event.at)}
      </Text>
      <View style={styles.event}>
        <Text size={13}>{text}</Text>
        {detail !== "" && (
          <Text color="muted" size={12}>
            {detail}
          </Text>
        )}
      </View>
    </View>
  );
}

export function HistoryList() {
  const { data, error } = usePolling(getHistory, REFRESH_MS);
  if (!data || data.events.length === 0) {
    return (
      <Text color={error ? "err" : "muted"} size={13}>
        {error ?? (data ? "No changes recorded yet" : "Loading history…")}
      </Text>
    );
  }
  return (
    <View>
      {data.events.map((event) => (
        <EventRow key={`${event.at}-${event.kind}`} event={event} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10, paddingVertical: 8, borderTopWidth: separatorWidth },
  time: { width: 104, lineHeight: 18, fontVariant: ["tabular-nums"] },
  event: { flex: 1, minWidth: 0, gap: 1 },
});
