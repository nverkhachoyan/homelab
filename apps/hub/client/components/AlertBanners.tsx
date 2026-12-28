import { Link } from "expo-router";
import { ChevronRight, TriangleAlert } from "lucide-react-native";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { HubAlert } from "../../server/types.js";
import { useHover } from "../hooks/useHover";
import { withAlpha } from "../lib/color";
import { findPluginSection, findPluginUi } from "../plugin";
import { sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Text } from "./Text";

function AlertBanner({ plugin, message }: HubAlert) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  const icon = findPluginUi(plugin)?.icon ?? TriangleAlert;
  return (
    <View role="alert">
      <Link href={sectionHref(findPluginSection(plugin))} asChild>
        <Pressable
          {...hoverProps}
          style={StyleSheet.flatten([
            styles.banner,
            {
              backgroundColor: colors.warnSoft,
              borderColor: withAlpha(colors.warn, hovered ? 0.55 : 0.32),
            },
          ])}
        >
          <Icon icon={icon} size={16} color={colors.warn} />
          <Text color="warn" size={13.5} weight="500" style={styles.message}>
            {message}
          </Text>
          <Icon icon={ChevronRight} size={15} color={colors.warn} />
        </Pressable>
      </Link>
    </View>
  );
}

export function AlertBanners({ alerts }: { alerts: HubAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <View style={styles.stack}>
      {alerts.map(({ plugin, message }) => (
        <AlertBanner key={`${plugin}:${message}`} plugin={plugin} message={message} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: metrics.touchTarget,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: Platform.OS === "ios" ? 0 : 1,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
  },
  message: { flex: 1 },
});
