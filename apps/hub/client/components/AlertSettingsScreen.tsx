import { BellRing, TriangleAlert } from "lucide-react-native";
import { Linking, StyleSheet, View } from "react-native";
import type { AlertSettings } from "../../server/types.js";
import { usePushBlocked } from "../auth/push";
import { isProblemAlert, useAlertSettings } from "../hooks/useAlertSettings";
import { scopeName, snoozeLabel } from "../lib/alerts";
import { Button } from "./Button";
import { Card } from "./Card";
import { SettingsPage } from "./SettingsLayout";
import { CardSkeleton } from "./Skeleton";
import { Switch } from "./Switch";
import { Text } from "./Text";

export function AlertSettingsScreen() {
  const { settings, error, load, change, snoozesOf, unsnooze, isUnsnoozing } = useAlertSettings();
  const isBlocked = usePushBlocked();

  const renderAlerts = (alerts: AlertSettings["alerts"]) =>
    alerts.map(({ id, title, detail, enabled }) => (
      <View key={id} style={styles.item}>
        <View style={styles.row}>
          <View style={styles.text}>
            <Text aria-hidden size={14} weight="500">
              {title}
            </Text>
            <Text color="muted" size={12.5}>
              {detail}
            </Text>
          </View>
          <Switch label={title} hideLabel checked={enabled} onChange={(next) => change(id, next)} />
        </View>
        {snoozesOf(id).map((snooze) => {
          const { scope } = snooze;
          return (
            <View key={scope ?? ""} style={styles.row}>
              <Text color="muted" size={12.5} style={styles.text}>
                {snoozeLabel(snooze)}
              </Text>
              <Button
                size="sm"
                label={`Unsnooze ${title}${scope ? `, ${scopeName(scope)}` : ""}`}
                loading={isUnsnoozing(id, scope)}
                onPress={() => void unsnooze(id, scope)}
              >
                Unsnooze
              </Button>
            </View>
          );
        })}
      </View>
    ));
  const problems = settings?.alerts.filter(isProblemAlert) ?? [];
  const others = settings?.alerts.filter((alert) => !isProblemAlert(alert)) ?? [];

  return (
    <SettingsPage
      title="Phone alerts"
      subtitle="Your own notification choices across all your phones"
      backHref="/settings"
    >
      <View style={styles.column}>
        {isBlocked && (
          <Card icon={TriangleAlert} title="This phone is blocking alerts" tone="warn">
            <Text size={13}>Nothing below can reach it until you allow notifications.</Text>
            <Button onPress={() => void Linking.openSettings()}>Open settings</Button>
          </Card>
        )}
        {!settings && (
          <Card icon={BellRing} title="Alerts" error={error}>
            {error ? (
              <Button onPress={() => void load()}>Try again</Button>
            ) : (
              <CardSkeleton rows={4} />
            )}
          </Card>
        )}
        {others.length > 0 && (
          <Card icon={BellRing} title="Alerts">
            {renderAlerts(others)}
          </Card>
        )}
        {problems.length > 0 && (
          <Card icon={TriangleAlert} title="Home problems">
            {renderAlerts(problems)}
          </Card>
        )}
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  column: { width: "100%", maxWidth: 640, gap: 14 },
  item: { gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 2 },
});
