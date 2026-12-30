import { router } from "expo-router";
import { BellRing, ChevronLeft, TriangleAlert } from "lucide-react-native";
import { Linking, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AlertSettings } from "../../server/types.js";
import { usePushBlocked } from "../auth/push";
import { isProblemAlert, useAlertSettings } from "../hooks/useAlertSettings";
import { useTheme } from "../theme";
import { Button } from "./Button";
import { Card } from "./Card";
import { CardSkeleton } from "./Skeleton";
import { Switch } from "./Switch";
import { Text } from "./Text";

const MAX_WIDTH = 640;

export function AlertSettingsScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { settings, error, load, change } = useAlertSettings();
  const isBlocked = usePushBlocked();

  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/overview"));
  const renderAlerts = (alerts: AlertSettings["alerts"]) =>
    alerts.map(({ id, title, detail, enabled }) => (
      <View key={id} style={styles.alert}>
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
    ));
  const problems = settings?.alerts.filter(isProblemAlert) ?? [];
  const others = settings?.alerts.filter((alert) => !isProblemAlert(alert)) ?? [];

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[
        styles.page,
        { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 },
      ]}
    >
      <View style={styles.header}>
        <Button variant="ghost" icon={ChevronLeft} label="Back" onPress={goBack} />
        <Text role="heading" aria-level={1} size={18} weight="600">
          Phone alerts
        </Text>
      </View>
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
          <Text color="muted" size={12.5}>
            These are your own choices, for all your phones.
          </Text>
        </Card>
      )}
      {problems.length > 0 && (
        <Card icon={TriangleAlert} title="Home problems">
          {renderAlerts(problems)}
          <Text color="muted" size={12.5}>
            You always hear it if the gate may be unlocked.
          </Text>
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", paddingHorizontal: 14, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  alert: { flexDirection: "row", alignItems: "center", gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 2 },
});
