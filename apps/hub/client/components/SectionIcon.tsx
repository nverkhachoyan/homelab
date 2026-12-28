import type { LucideIcon } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import type { SectionHealth } from "../lib/shell";
import { useTheme } from "../theme";
import { Icon } from "./Icon";

interface SectionIconProps {
  icon: LucideIcon;
  color: string;
  size?: number;
  health?: SectionHealth;
}

export function SectionIcon({ icon, color, size = 18, health }: SectionIconProps) {
  const { colors } = useTheme();
  return (
    <View>
      <Icon icon={icon} size={size} color={color} />
      {health && (
        <View
          role="img"
          aria-label={health === "err" ? "Has an error" : "Has a warning"}
          style={[styles.dot, { backgroundColor: colors[health], borderColor: colors.sidebarBg }]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    position: "absolute",
    top: -4,
    right: -6,
    width: 11,
    height: 11,
    borderWidth: 2,
    borderRadius: 999,
  },
});
