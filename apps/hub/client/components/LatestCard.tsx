import { router } from "expo-router";
import { Activity } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { useActivity } from "../hooks/useActivity";
import { useIsConnected } from "../hooks/useHubStatus";
import { formatTimeAgo } from "../lib/format";
import { findPluginUi } from "../plugin";
import { separatorWidth, useTheme } from "../theme";
import { Button } from "./Button";
import { HomeSurface } from "./HomeCard";
import { Icon } from "./Icon";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";

const VISIBLE = 3;

/** The last few things that happened. The rest has a page of its own. */
export function LatestCard() {
  const { colors } = useTheme();
  const { events, isLoading, error } = useActivity();
  const isConnected = useIsConnected();
  const visible = events.slice(0, VISIBLE);
  return (
    <HomeSurface>
      <View style={styles.head}>
        <Text role="heading" aria-level={2} weight="600">
          Latest
        </Text>
        {events.length > VISIBLE && (
          <Button
            size="sm"
            variant="ghost"
            role="link"
            label="Show all activity"
            onPress={() => router.push("/overview/activity")}
          >
            Show all
          </Button>
        )}
      </View>
      {visible.map(({ id, source, title, timestamp }) => (
        <View key={id} style={[styles.row, { borderColor: colors.border }]}>
          <Icon icon={findPluginUi(source)?.icon ?? Activity} size={16} color={colors.accent} />
          <Text size={13.5} numberOfLines={2} style={styles.title}>
            {title}
          </Text>
          <Text color="muted" size={12} style={styles.time}>
            {formatTimeAgo(timestamp)}
          </Text>
        </View>
      ))}
      {visible.length === 0 && isLoading && <CardSkeleton rows={VISIBLE} />}
      {visible.length === 0 && !isLoading && isConnected && (
        <Text color="muted" size={13}>
          {error ? "Could not load what happened." : "Nothing has happened yet."}
        </Text>
      )}
    </HomeSurface>
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 32,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
    paddingTop: 8,
    borderTopWidth: separatorWidth,
  },
  title: { flex: 1 },
  time: { flexShrink: 0, fontVariant: ["tabular-nums"] },
});
