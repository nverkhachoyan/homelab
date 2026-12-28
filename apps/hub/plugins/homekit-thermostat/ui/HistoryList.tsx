import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  formatRunTime,
  formatWhen,
  haptics,
  Icon,
  metrics,
  Reveal,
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
  const detail = event.source === "hub" ? "From the hub" : "Outside the hub";
  return event.kind === "mode"
    ? { text: `Mode ${event.from} → ${event.to}`, detail }
    : { text: `Target ${event.from}° → ${event.to}°`, detail };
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

function EventList() {
  const { data, error } = usePolling(getHistory, REFRESH_MS);
  if (!data || data.events.length === 0) {
    return (
      <Text color={error ? "err" : "muted"} size={13}>
        {error ?? (data ? "No changes recorded yet" : "Loading history…")}
      </Text>
    );
  }
  return (
    <ScrollView nestedScrollEnabled style={styles.list}>
      {data.events.map((event) => (
        <EventRow key={`${event.at}-${event.kind}`} event={event} />
      ))}
    </ScrollView>
  );
}

export function HistoryList() {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        role="button"
        aria-expanded={open}
        onPress={() => {
          haptics.selection();
          setOpen((current) => !current);
        }}
        style={styles.toggle}
      >
        <Icon icon={open ? ChevronDown : ChevronRight} size={14} color={colors.muted} />
        <Text color="muted" size={13}>
          Thermostat history
        </Text>
      </Pressable>
      {open && (
        <Reveal>
          <EventList />
        </Reveal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: metrics.touchTarget },
  list: { maxHeight: 280, flexGrow: 0 },
  row: { flexDirection: "row", gap: 10, paddingVertical: 8, borderTopWidth: separatorWidth },
  time: { width: 104, lineHeight: 18, fontVariant: ["tabular-nums"] },
  event: { flex: 1, minWidth: 0, gap: 1 },
});
