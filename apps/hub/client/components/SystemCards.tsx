import { Link } from "expo-router";
import { ChevronRight, Settings, Waypoints } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import type { Tone } from "../../server/types.js";
import { useHover } from "../hooks/useHover";
import { useHub } from "../hooks/useHub";
import { formatUptime } from "../lib/format";
import { sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { Card } from "./Card";
import { Icon } from "./Icon";
import { List, ListRow } from "./List";
import { Text } from "./Text";

function StatusDot({ tone }: { tone: Tone }) {
  const { colors } = useTheme();
  return <View aria-hidden style={[styles.dot, { backgroundColor: colors[tone] }]} />;
}

export function ConnectionsCard() {
  const { plugins, mqttConnected, uptimeSeconds, userEmail } = useHub();
  const details = [`Hub up ${formatUptime(uptimeSeconds)}`, userEmail];
  return (
    <Card icon={Waypoints} title="Connections">
      <List>
        {mqttConnected !== null && (
          <ListRow
            title={`MQTT: ${mqttConnected ? "connected" : "offline"}`}
            trailing={<StatusDot tone={mqttConnected ? "ok" : "err"} />}
          />
        )}
        {plugins.map(
          ({ id, pill }) =>
            pill && (
              <ListRow key={id} title={pill.text} trailing={<StatusDot tone={pill.tone} />} />
            ),
        )}
      </List>
      <Text color="muted" size={12.5}>
        {details.filter(Boolean).join(" · ")}
      </Text>
    </Card>
  );
}

export function SettingsShortcutCard() {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  return (
    <Link href={sectionHref("settings")} asChild>
      <Pressable
        {...hoverProps}
        style={StyleSheet.flatten([
          styles.shortcut,
          {
            backgroundColor: hovered ? colors.surfaceHover : colors.surface,
            borderColor: colors.border,
            boxShadow: colors.shadowCard,
          },
        ])}
      >
        <Icon icon={Settings} size={17} color={colors.accent} />
        <View style={styles.shortcutText}>
          <Text weight="600">Settings</Text>
          <Text color="muted" size={12}>
            Manage plugins, roles, alerts & devices
          </Text>
        </View>
        <Icon icon={ChevronRight} size={16} color={colors.muted} />
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 999 },
  shortcut: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 60,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderRadius: metrics.radius,
  },
  shortcutText: { flex: 1, minWidth: 0, gap: 2 },
});
