import { Slot } from "expo-router";
import { useEffect } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useLayout } from "../hooks/useLayout";
import { useSectionShortcuts } from "../hooks/useSectionShortcuts";
import { useSections } from "../hooks/useSections";
import { useTheme } from "../theme";
import { BottomTabBar } from "./BottomTabBar";
import { Sidebar } from "./Sidebar";

export function SettingsStack() {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const { status, sections, health } = useSections();
  const title = status?.title ?? "Homelab Hub";

  useSectionShortcuts(sections);

  useEffect(() => {
    if (Platform.OS === "web") document.title = `Settings · ${title}`;
  }, [title]);

  return (
    <View
      style={[styles.root, isWide ? styles.wide : styles.narrow, { backgroundColor: colors.bg }]}
    >
      {isWide && (
        <Sidebar
          title={title}
          sections={sections}
          current="settings"
          health={health}
          links={status?.links ?? []}
        />
      )}
      <View style={styles.content}>
        <Slot />
      </View>
      {!isWide && <BottomTabBar sections={sections} current="settings" health={health} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  wide: { flexDirection: "row" },
  narrow: { flexDirection: "column" },
  content: { flex: 1, minWidth: 0 },
});
