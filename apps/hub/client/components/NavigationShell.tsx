import { usePathname } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { useEffect } from "react";
import { Platform } from "react-native";
import { useLayout } from "../hooks/useLayout";
import { useSectionShortcuts } from "../hooks/useSectionShortcuts";
import { useSections } from "../hooks/useSections";
import { hasOwnTab, SECTIONS, sectionHref } from "../sections";
import { useTheme } from "../theme";
import { BottomTabBar } from "./BottomTabBar";
import { Sidebar } from "./Sidebar";

export function NavigationShell() {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const { status, sections, health } = useSections();
  const pathname = usePathname();
  const title = status?.title ?? "Homelab Hub";
  const current =
    SECTIONS.find(({ id }) => {
      const href = sectionHref(id);
      return pathname === href || pathname.startsWith(`${href}/`);
    }) ?? SECTIONS[0];

  useSectionShortcuts(sections);

  useEffect(() => {
    if (Platform.OS === "web") document.title = `${current.label} · ${title}`;
  }, [current.label, title]);

  return (
    <Tabs
      backBehavior="history"
      tabBar={() =>
        isWide ? (
          <Sidebar
            title={title}
            sections={sections}
            current={current.id}
            health={health}
            links={status?.links ?? []}
          />
        ) : (
          <BottomTabBar sections={sections} current={current.id} health={health} />
        )
      }
      screenOptions={{
        headerShown: false,
        tabBarPosition: isWide ? "left" : "bottom",
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      {SECTIONS.filter(({ id }) => hasOwnTab(id)).map(({ id, label }) => (
        <Tabs.Screen key={id} name={id} options={{ title: label }} />
      ))}
    </Tabs>
  );
}
