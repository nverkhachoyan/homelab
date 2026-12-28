import { Monitor, Moon, RefreshCw, Sun } from "lucide-react-native";
import { useContext } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../auth/AuthProvider";
import { HubContext } from "../hooks/useHub";
import { useHubConnection } from "../hooks/useHubStatus";
import { useLayout } from "../hooks/useLayout";
import { useRefreshAll } from "../hooks/usePolling";
import { metrics, type ThemePreference, useTheme } from "../theme";
import { AccountMenu } from "./AccountMenu";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Text } from "./Text";

const THEME_BUTTONS = {
  system: { icon: Monitor, label: "Theme: System (switch to Dark)" },
  dark: { icon: Moon, label: "Theme: Dark (switch to Light)" },
  light: { icon: Sun, label: "Theme: Light (switch to System)" },
} satisfies Record<ThemePreference, object>;

interface HeaderProps {
  title: string;
  paddingLeft: number;
  paddingRight: number;
}

/** Shows only what needs attention. The System page lists every connection. */
export function Header({ title, paddingLeft, paddingRight }: HeaderProps) {
  const { colors, preference, cycleTheme } = useTheme();
  const { isWide } = useLayout();
  const insets = useSafeAreaInsets();
  const refreshAll = useRefreshAll();
  const status = useContext(HubContext);
  const { error, refreshing } = useHubConnection();
  const { state } = useAuth();
  const signedIn = state.status === "signed-in" ? state : null;
  const user = status?.user ?? signedIn?.user;

  const pills = (status?.plugins ?? []).flatMap(({ id, pill }) =>
    pill && (pill.tone === "warn" || pill.tone === "err") ? [{ id, ...pill }] : [],
  );
  const mqttOffline = status?.mqttConnected === false;
  const problems = (error || mqttOffline || pills.length > 0) && (
    <View style={[styles.badges, !isWide && styles.badgeRow]}>
      {error && <Badge tone="err">Hub unreachable</Badge>}
      {mqttOffline && <Badge tone="err">MQTT offline</Badge>}
      {pills.map(({ id, tone, text }) => (
        <Badge key={id} tone={tone}>
          {text}
        </Badge>
      ))}
    </View>
  );

  return (
    <View style={{ paddingTop: insets.top, borderBottomWidth: 1, borderColor: colors.border }}>
      <View style={[styles.width, { paddingLeft, paddingRight }]}>
        <View style={styles.bar}>
          <View style={styles.lead}>
            <Text
              role="heading"
              aria-level={1}
              size={18}
              weight="600"
              numberOfLines={1}
              style={styles.title}
            >
              {title}
            </Text>
            {!status && !error && <Badge tone="muted">Connecting…</Badge>}
            {isWide && problems}
            {status?.quietHours.active && (
              <View role="img" aria-label="Quiet hours">
                <Badge tone="muted">
                  <Moon size={12} color={colors.muted} />
                  {isWide && "Quiet hours"}
                </Badge>
              </View>
            )}
          </View>
          <View style={styles.actions}>
            <Button variant="ghost" {...THEME_BUTTONS[preference]} onPress={cycleTheme} />
            <Button
              variant="ghost"
              icon={RefreshCw}
              spinning={refreshing}
              label="Refresh all"
              onPress={refreshAll}
            />
            {user && <AccountMenu user={user} oidcEnabled={signedIn?.oidcEnabled ?? false} />}
          </View>
        </View>
        {!isWide && problems}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  width: { width: "100%", maxWidth: metrics.contentMaxWidth, alignSelf: "center" },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 56,
  },
  lead: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  title: { flexShrink: 1, letterSpacing: -0.36 },
  badges: { flexShrink: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 },
  badgeRow: { paddingBottom: 10 },
  actions: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4 },
});
