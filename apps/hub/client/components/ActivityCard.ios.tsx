import { router } from "expo-router";
import { Activity } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { useActivity } from "../hooks/useActivity";
import { formatTimeAgo } from "../lib/format";
import { ActivityRow } from "./ActivityRow.ios";
import { Button } from "./Button";
import { Card } from "./Card";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";

const VISIBLE = 5;

export function ActivityCard() {
  const { events, isLoading, error } = useActivity();
  const visible = events.slice(0, VISIBLE);
  return (
    <Card
      icon={Activity}
      title="Recent activity"
      error={error}
      action={
        events.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            role="link"
            label="Show all activity"
            onPress={() => router.push("/overview/activity")}
          >
            Show All
          </Button>
        )
      }
    >
      {visible.length > 0 && (
        <View style={styles.rows}>
          {visible.map((entry, index) => (
            <ActivityRow
              key={entry.id}
              entry={entry}
              time={formatTimeAgo(entry.timestamp)}
              isLast={index === visible.length - 1}
            />
          ))}
        </View>
      )}
      {events.length === 0 && isLoading && <CardSkeleton rows={3} />}
      {events.length === 0 && !isLoading && !error && (
        <Text color="muted" size={13}>
          No activity recorded yet.
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  rows: { marginHorizontal: -16, marginVertical: -8 },
});
