import { useIsFocused } from "expo-router";
import { Stack } from "expo-router/stack";
import { useState } from "react";
import { RefreshControl, SectionList, StyleSheet, View } from "react-native";
import { ACTIVITY_FILTERS, type ActivityFilter, useActivity } from "../hooks/useActivity";
import { PollingScope } from "../hooks/usePolling";
import { usePullToRefresh } from "../hooks/usePullToRefresh";
import { groupByDay } from "../lib/activity";
import { formatTime } from "../lib/format";
import { metrics, useTheme } from "../theme";
import { ActivityRow } from "./ActivityRow.ios";
import { ErrorNotice } from "./Notice";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";

const { Menu, MenuAction } = Stack.Toolbar;

interface ActivityFeedProps {
  search: string;
  filter: ActivityFilter;
}

function ActivityFeed({ search, filter }: ActivityFeedProps) {
  const { colors } = useTheme();
  const pull = usePullToRefresh();
  const { events, isLoading, error, q } = useActivity(search, filter);
  const kind = filter === "all" ? "" : `${filter} `;
  return (
    <SectionList
      sections={groupByDay(events, new Date())}
      keyExtractor={({ id }) => id}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl {...pull} />}
      contentContainerStyle={styles.content}
      renderSectionHeader={({ section }) => (
        <Text role="heading" size={14} weight="600" style={styles.heading}>
          {section.title}
        </Text>
      )}
      renderItem={({ item, index, section }) => {
        const isLast = index === section.data.length - 1;
        return (
          <View
            style={[
              { backgroundColor: colors.surface },
              index === 0 && styles.first,
              isLast && styles.last,
            ]}
          >
            <ActivityRow entry={item} time={formatTime(item.timestamp)} isLast={isLast} />
          </View>
        );
      }}
      ListHeaderComponent={error ? <ErrorNotice>{error}</ErrorNotice> : undefined}
      ListEmptyComponent={
        isLoading ? (
          <CardSkeleton rows={6} />
        ) : error ? undefined : (
          <Text color="muted" size={13} style={styles.empty}>
            {q ? `No ${kind}activity matches “${q}”.` : `No ${kind}activity recorded yet.`}
          </Text>
        )
      }
    />
  );
}

export function ActivityScreen() {
  const isFocused = useIsFocused();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ActivityFilter>("all");
  return (
    <>
      <PollingScope active={isFocused}>
        <ActivityFeed search={search} filter={filter} />
      </PollingScope>
      <Stack.Screen options={{ title: "Activity" }} />
      <Stack.SearchBar
        placeholder="Search activity"
        autoCapitalize="none"
        hideWhenScrolling={false}
        onChangeText={({ nativeEvent }) => setSearch(nativeEvent.text)}
        onCancelButtonPress={() => setSearch("")}
      />
      <Stack.Toolbar placement="right">
        <Menu
          icon="line.3.horizontal.decrease"
          accessibilityLabel="Filter activity"
          variant={filter === "all" ? "plain" : "prominent"}
        >
          {ACTIVITY_FILTERS.map(({ value, label }) => (
            <MenuAction key={value} isOn={filter === value} onPress={() => setFilter(value)}>
              {label}
            </MenuAction>
          ))}
        </Menu>
      </Stack.Toolbar>
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  heading: { paddingTop: 20, paddingBottom: 8, paddingHorizontal: 16 },
  first: {
    borderTopLeftRadius: metrics.radius,
    borderTopRightRadius: metrics.radius,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  last: {
    borderBottomLeftRadius: metrics.radius,
    borderBottomRightRadius: metrics.radius,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  empty: { paddingTop: 48, textAlign: "center" },
});
