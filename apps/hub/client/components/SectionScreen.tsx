import { Redirect, router } from "expo-router";
import { Monitor, Moon, Shield, Sun } from "lucide-react-native";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayout } from "../hooks/useLayout";
import { useSections } from "../hooks/useSections";
import { SECTIONS, type SectionId, sectionHref } from "../sections";
import { metrics, type ThemePreference, useTheme } from "../theme";
import { AlertBanners } from "./AlertBanners";
import { Button } from "./Button";
import { Card } from "./Card";
import { Text } from "./Text";

const THEME_BUTTONS = {
  system: { icon: Monitor, label: "Theme: System (switch to Dark)" },
  dark: { icon: Moon, label: "Theme: Dark (switch to Light)" },
  light: { icon: Sun, label: "Theme: Light (switch to System)" },
} satisfies Record<ThemePreference, object>;

export function SectionScreen({ id, children }: { id: SectionId; children?: ReactNode }) {
  const { colors, preference, cycleTheme } = useTheme();
  const { isWide, gap } = useLayout();
  const { status, sections } = useSections();
  const insets = useSafeAreaInsets();
  const section = SECTIONS.find((candidate) => candidate.id === id);

  if (!section || !sections.includes(section)) return <Redirect href="/overview" />;

  const gutter = isWide ? 28 : 14;
  const paddingLeft = gutter + (isWide ? 0 : insets.left);
  const paddingRight = gutter + insets.right;
  const hiddenOnPhones = sections.find(({ desktopOnlyTab }) => desktopOnlyTab);

  return (
    <View style={styles.screen}>
      <View style={{ paddingTop: insets.top, borderBottomWidth: 1, borderColor: colors.border }}>
        <View style={[styles.width, styles.header, { paddingLeft, paddingRight }]}>
          <Text role="heading" aria-level={1} size={18} weight="600" style={styles.title}>
            {section.label}
          </Text>
          <View style={styles.actions}>
            {!isWide && hiddenOnPhones && hiddenOnPhones.id !== id && (
              <Button
                variant="ghost"
                icon={Shield}
                label={hiddenOnPhones.label}
                onPress={() => router.navigate(sectionHref(hiddenOnPhones.id))}
              />
            )}
            <Button variant="ghost" {...THEME_BUTTONS[preference]} onPress={cycleTheme} />
          </View>
        </View>
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.width,
          { gap, paddingLeft, paddingRight, paddingTop: gap, paddingBottom: isWide ? 48 : 22 },
        ]}
      >
        {status && <AlertBanners alerts={status.alerts} />}
        {children ?? (
          <Card icon={section.icon} title={section.label}>
            <Text color="muted" size={13}>
              Nothing to show here yet.
            </Text>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  width: { width: "100%", maxWidth: metrics.contentMaxWidth, alignSelf: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 56,
  },
  title: { flexShrink: 1, letterSpacing: -0.36 },
  actions: { flexDirection: "row", alignItems: "center", gap: 4 },
});
