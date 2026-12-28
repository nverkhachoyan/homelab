import { Activity, Search, X } from "lucide-react-native";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { ActivityCategory, ActivityEntry } from "../../server/types.js";
import { hubApi } from "../api";
import { useDebounced } from "../hooks/useDebounced";
import { useLayout } from "../hooks/useLayout";
import { usePolling } from "../hooks/usePolling";
import { type ActivityQuery, describeSource, filterActivity } from "../lib/activity";
import { formatTimeAgo } from "../lib/format";
import { metrics, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";
import { ChipGroup, type ChipOption } from "./ChipGroup";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";

const POLL_MS = 30_000;
const SEARCH_DEBOUNCE_MS = 350;
const INITIAL_VISIBLE = 8;

type Filter = "all" | ActivityCategory;

const FILTERS: ChipOption<Filter>[] = [
  { value: "all", label: "All" },
  { value: "home", label: "Home" },
  { value: "security", label: "Security" },
  { value: "system", label: "System" },
  { value: "notify", label: "Notify" },
];

function useActivity({ q, category }: ActivityQuery) {
  const fetcher = useMemo(
    () => (q || category ? () => hubApi.getActivity({ q, category }) : hubApi.getActivity),
    [q, category],
  );
  const { data, error } = usePolling(fetcher, POLL_MS, { topic: "activity" });
  const recent = usePolling(hubApi.getActivity, POLL_MS, { enabled: false }).data;
  return {
    events: data?.events ?? filterActivity(recent?.events ?? [], { q, category }),
    isLoading: !data && !error,
    error,
  };
}

function SearchField({ value, onChange }: { value: string; onChange(value: string): void }) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const [focused, setFocused] = useState(false);
  const height = isWide ? 36 : metrics.touchTarget;
  return (
    <View
      style={[
        styles.search,
        {
          backgroundColor: colors.bg,
          borderColor: focused ? colors.accent : colors.border,
          height,
        },
      ]}
    >
      <Search size={15} color={colors.muted} />
      <TextInput
        aria-label="Search activity"
        placeholder="Search activity…"
        placeholderTextColor={colors.muted}
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        maxLength={100}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        // iOS browsers zoom in on fields with text smaller than 16px.
        style={[styles.input, { color: colors.text, fontSize: isWide ? 13 : 16 }]}
      />
      {value !== "" && (
        <Pressable
          role="button"
          aria-label="Clear search"
          onPress={() => onChange("")}
          style={[styles.clear, { width: height }]}
        >
          <X size={15} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );
}

function ActivityRow({ entry, isFirst }: { entry: ActivityEntry; isFirst: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { borderColor: colors.border, borderTopWidth: isFirst ? 0 : 1 }]}>
      <View aria-hidden style={[styles.dot, { backgroundColor: colors[entry.tone] }]} />
      <View style={styles.main}>
        <Text size={13.5} weight="500">
          {entry.title}
        </Text>
        <Text color="muted" size={12}>
          {describeSource(entry)}
        </Text>
      </View>
      <Text color="muted" size={12} style={styles.time}>
        {formatTimeAgo(entry.timestamp)}
      </Text>
    </View>
  );
}

export function ActivityCard() {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(false);

  const typed = search.trim();
  const settled = useDebounced(typed, SEARCH_DEBOUNCE_MS);
  const q = typed && settled;
  const { events, isLoading, error } = useActivity({
    q: q || undefined,
    category: filter === "all" ? undefined : filter,
  });
  const visible = expanded ? events : events.slice(0, INITIAL_VISIBLE);
  const kind = filter === "all" ? "" : `${filter} `;

  return (
    <Card
      icon={Activity}
      title="Recent activity"
      error={error}
      action={
        events.length > 0 && (
          <Badge tone="muted">
            {events.length} {events.length === 1 ? "event" : "events"}
          </Badge>
        )
      }
    >
      <SearchField
        value={search}
        onChange={(value) => {
          setSearch(value);
          setExpanded(false);
        }}
      />
      <ChipGroup
        label="Filter activity by category"
        options={FILTERS}
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setExpanded(false);
        }}
      />
      {visible.length > 0 && (
        <View>
          {visible.map((entry, index) => (
            <ActivityRow key={entry.id} entry={entry} isFirst={index === 0} />
          ))}
        </View>
      )}
      {events.length > INITIAL_VISIBLE && (
        <Button onPress={() => setExpanded((current) => !current)}>
          {expanded ? "Show less" : `Show all (${events.length})`}
        </Button>
      )}
      {events.length === 0 && isLoading && <CardSkeleton rows={3} />}
      {events.length === 0 && !isLoading && !error && (
        <Text color="muted" size={13}>
          {q ? `No ${kind}activity matches “${q}”.` : `No ${kind}activity recorded yet.`}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  input: { flex: 1, minWidth: 0, height: "100%", paddingVertical: 0, outlineWidth: 0 },
  clear: { height: "100%", alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", gap: 10, paddingVertical: 10 },
  dot: { width: 7, height: 7, borderRadius: 999, marginTop: 6 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  time: { flexShrink: 0, lineHeight: 19, fontVariant: ["tabular-nums"] },
});
