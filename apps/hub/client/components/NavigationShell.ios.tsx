import { NativeTabs } from "expo-router/native-tabs";
import { View } from "react-native";
import { useAuth } from "../auth/AuthProvider";
import { useHubConnection } from "../hooks/useHubStatus";
import { useSections } from "../hooks/useSections";
import { symbolFor } from "../lib/symbols.ios";
import { SECTIONS } from "../sections";
import { useTheme } from "../theme";

const { Badge, Icon, Label } = NativeTabs.Trigger;

const TABS = SECTIONS.filter(({ desktopOnlyTab }) => !desktopOnlyTab);

export function NavigationShell() {
  const { colors } = useTheme();
  const { status, sections, health } = useSections();
  const { error } = useHubConnection();
  const { state } = useAuth();
  const isAdmin = state.status === "signed-in" && state.user?.role === "admin";

  // Changing which tabs are visible remounts them all, so wait until the visible ones are known.
  if (!status && !error && !isAdmin) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }
  return (
    <NativeTabs
      tintColor={colors.accent}
      minimizeBehavior="onScrollDown"
      backBehavior="history"
      sidebarAdaptable
    >
      {TABS.map((section) => {
        const level = health.get(section.id);
        return (
          <NativeTabs.Trigger
            key={section.id}
            name={section.id}
            hidden={!sections.includes(section)}
          >
            <Icon sf={symbolFor(section.icon)} />
            <Label>{section.label}</Label>
            {level === "err" && <Badge>!</Badge>}
          </NativeTabs.Trigger>
        );
      })}
    </NativeTabs>
  );
}
