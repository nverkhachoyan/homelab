import { Link } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SectionHealth } from "../lib/shell";
import { type Section, type SectionId, sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { SectionIcon } from "./SectionIcon";
import { Text } from "./Text";

export interface BottomTabBarProps {
  sections: Section[];
  current: SectionId;
  health: Map<SectionId, SectionHealth>;
}

export function BottomTabBar({ sections, current, health }: BottomTabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      role="navigation"
      aria-label="Sections"
      style={[
        styles.bar,
        {
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          backgroundColor: colors.sidebarBg,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.tabs}>
        {sections
          .filter(({ desktopOnlyTab }) => !desktopOnlyTab)
          .map(({ id, label, icon }) => {
            const active = id === current;
            return (
              <Link key={id} href={sectionHref(id)} asChild>
                <Pressable
                  aria-current={active ? "page" : undefined}
                  accessibilityState={{ selected: active }}
                  style={styles.tab}
                >
                  {active && (
                    <View style={[styles.indicator, { backgroundColor: colors.accent }]} />
                  )}
                  <SectionIcon
                    icon={icon}
                    size={20}
                    color={active ? colors.accent : colors.muted}
                    health={health.get(id)}
                  />
                  <Text
                    color={active ? "accent" : "muted"}
                    size={11}
                    weight="500"
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.2}
                  >
                    {label}
                  </Text>
                </Pressable>
              </Link>
            );
          })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: 1 },
  tabs: {
    flexDirection: "row",
    alignSelf: "center",
    width: "100%",
    maxWidth: 560,
    height: metrics.tabBarHeight,
  },
  tab: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 4 },
  indicator: {
    position: "absolute",
    top: 0,
    width: 24,
    height: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
  },
});
