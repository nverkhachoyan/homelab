import { NativeTabs } from "expo-router/native-tabs";
import { useSections } from "../hooks/useSections";
import { symbolFor } from "../lib/symbols.ios";
import { SECTIONS } from "../sections";
import { useTheme } from "../theme";

const { Badge, Icon, Label } = NativeTabs.Trigger;

const TABS = SECTIONS.filter(({ desktopOnlyTab }) => !desktopOnlyTab);

export function NavigationShell() {
  const { colors } = useTheme();
  const { sections, health } = useSections();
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
