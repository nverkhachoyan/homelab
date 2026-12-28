import { Link } from "expo-router";
import { ChevronRight, ExternalLink, LayoutGrid, Shield, Waypoints } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import type { HubLink, Tone } from "../../server/types.js";
import { useHover } from "../hooks/useHover";
import { useHub } from "../hooks/useHub";
import { useOpenLink } from "../hooks/useOpenLink";
import { formatUptime } from "../lib/format";
import { sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { Button } from "./Button";
import { Card } from "./Card";
import { Icon } from "./Icon";
import { List, ListRow } from "./List";
import { Text } from "./Text";

function StatusDot({ tone }: { tone: Tone }) {
  const { colors } = useTheme();
  return <View aria-hidden style={[styles.dot, { backgroundColor: colors[tone] }]} />;
}

export function ConnectionsCard() {
  const { plugins, mqttConnected, quietHours, uptimeSeconds, userEmail } = useHub();
  const details = [
    `Hub up ${formatUptime(uptimeSeconds)}`,
    quietHours.range && `Quiet hours ${quietHours.range}`,
    userEmail,
  ];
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

/** For phones, where the sidebar with these links is hidden. */
export function ServicesCard({ links }: { links: HubLink[] }) {
  const openLink = useOpenLink();
  return (
    <Card icon={LayoutGrid} title="Services">
      <View style={styles.services}>
        {links.map(({ label, url }) => (
          <View key={url} style={styles.service}>
            <Button role="link" icon={ExternalLink} onPress={() => openLink(url)}>
              {label}
            </Button>
          </View>
        ))}
      </View>
    </Card>
  );
}

export function AdminShortcutCard() {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  return (
    <Link href={sectionHref("admin")} asChild>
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
        <Icon icon={Shield} size={17} color={colors.accent} />
        <View style={styles.shortcutText}>
          <Text weight="600">Admin & Family Access</Text>
          <Text color="muted" size={12}>
            Manage permissions, users & devices
          </Text>
        </View>
        <Icon icon={ChevronRight} size={16} color={colors.muted} />
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  dot: { width: 8, height: 8, borderRadius: 999 },
  services: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  service: { flexGrow: 1, flexBasis: 130 },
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
