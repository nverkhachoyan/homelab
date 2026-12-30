import { router, useIsFocused } from "expo-router";
import { Activity, ChevronLeft, Search, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ActivityEntry } from "../../server/types.js";
import { ACTIVITY_FILTERS, type ActivityFilter, useActivity } from "../hooks/useActivity";
import { useLayout } from "../hooks/useLayout";
import { PollingScope } from "../hooks/usePolling";
import { describeSource, groupByDay } from "../lib/activity";
import { formatTime } from "../lib/format";
import { metrics, separatorWidth, useTheme } from "../theme";
import { Button } from "./Button";
import { Card } from "./Card";
import { ChipGroup } from "./ChipGroup";
import { Icon } from "./Icon";
import { ErrorNotice } from "./Notice";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";

const MAX_WIDTH = 720;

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
      <Icon icon={Search} size={15} color={colors.muted} />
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
          <Icon icon={X} size={15} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );
}

function ActivityRow({ entry, isFirst }: { entry: ActivityEntry; isFirst: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.row,
        { borderColor: colors.border, borderTopWidth: isFirst ? 0 : separatorWidth },
      ]}
    >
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
        {formatTime(entry.timestamp)}
      </Text>
    </View>
  );
}

function ActivityFeed() {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [search, setSearch] = useState("");
  const { events, isLoading, error, q } = useActivity(search, filter);
  const kind = filter === "all" ? "" : `${filter} `;

  return (
    <>
      <SearchField value={search} onChange={setSearch} />
      <ChipGroup<ActivityFilter>
        label="Filter activity by category"
        options={ACTIVITY_FILTERS}
        value={filter}
        onChange={setFilter}
      />
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {groupByDay(events, new Date()).map(({ title, data }) => (
        <Card key={title} icon={Activity} title={title}>
          <View>
            {data.map((entry, index) => (
              <ActivityRow key={entry.id} entry={entry} isFirst={index === 0} />
            ))}
          </View>
        </Card>
      ))}
      {events.length === 0 && isLoading && <CardSkeleton rows={6} />}
      {events.length === 0 && !isLoading && !error && (
        <Text color="muted" size={13}>
          {q ? `No ${kind}activity matches “${q}”.` : `No ${kind}activity recorded yet.`}
        </Text>
      )}
    </>
  );
}

export function ActivityScreen() {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/overview"));
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.page,
        { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 },
      ]}
    >
      <View style={styles.header}>
        <Button variant="ghost" icon={ChevronLeft} label="Back" onPress={goBack} />
        <Text role="heading" aria-level={1} size={18} weight="600">
          Activity
        </Text>
      </View>
      <PollingScope active={isFocused}>
        <ActivityFeed />
      </PollingScope>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", paddingHorizontal: 14, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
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
