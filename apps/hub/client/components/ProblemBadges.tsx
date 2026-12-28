import { useContext } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { HubContext } from "../hooks/useHub";
import { useHubConnection } from "../hooks/useHubStatus";
import { Badge } from "./Badge";

/** Shows only what needs attention. The System page lists every connection. */
export function ProblemBadges({ style }: { style?: StyleProp<ViewStyle> }) {
  const status = useContext(HubContext);
  const { error } = useHubConnection();
  const mqttOffline = status?.mqttConnected === false;
  const pills = (status?.plugins ?? []).flatMap(({ id, pill }) =>
    pill && (pill.tone === "warn" || pill.tone === "err") ? [{ id, ...pill }] : [],
  );
  if (!error && !mqttOffline && pills.length === 0) return null;
  return (
    <View style={[styles.badges, style]}>
      {error && <Badge tone="err">Hub unreachable</Badge>}
      {mqttOffline && <Badge tone="err">MQTT offline</Badge>}
      {pills.map(({ id, tone, text }) => (
        <Badge key={id} tone={tone}>
          {text}
        </Badge>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  badges: { flexShrink: 1, flexDirection: "row", flexWrap: "wrap", gap: 6 },
});
