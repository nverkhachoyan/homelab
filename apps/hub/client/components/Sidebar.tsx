import { Link } from "expo-router";
import { Activity, ExternalLink } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { HubLink } from "../../server/types.js";
import { useHover } from "../hooks/useHover";
import type { SectionHealth } from "../lib/shell";
import { type Section, type SectionId, sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import { SectionIcon } from "./SectionIcon";
import { Text } from "./Text";

interface SectionLinkProps {
  section: Section;
  shortcut: number;
  active: boolean;
  health?: SectionHealth;
}

function SectionLink({ section, shortcut, active, health }: SectionLinkProps) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  const highlighted = active || hovered;
  return (
    <Link href={sectionHref(section.id)} asChild>
      <Pressable
        {...hoverProps}
        aria-current={active ? "page" : undefined}
        accessibilityState={{ selected: active }}
        style={StyleSheet.flatten([
          styles.link,
          highlighted && { backgroundColor: colors.surface2 },
        ])}
      >
        {active && <View style={[styles.indicator, { backgroundColor: colors.accentStrong }]} />}
        <SectionIcon
          icon={section.icon}
          color={active ? colors.accent : highlighted ? colors.text : colors.muted}
          health={health}
        />
        <Text color={highlighted ? "text" : "muted"} size={13.5} weight="500">
          {section.label}
        </Text>
        <View
          aria-hidden
          style={[
            styles.shortcut,
            {
              backgroundColor: colors.bg,
              borderColor: colors.border,
              opacity: highlighted ? 1 : 0.65,
            },
          ]}
        >
          <Text color="muted" size={10.5} weight="500">
            {shortcut}
          </Text>
        </View>
      </Pressable>
    </Link>
  );
}

function ServiceLink({ label, url }: HubLink) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  return (
    <Link href={url as `https://${string}`} target="_blank" rel="noreferrer" asChild>
      <Pressable
        {...hoverProps}
        style={StyleSheet.flatten([
          styles.link,
          styles.service,
          hovered && { backgroundColor: colors.surface2 },
        ])}
      >
        <Text color={hovered ? "text" : "muted"} size={13} weight="500">
          {label}
        </Text>
        <Icon icon={ExternalLink} size={12} color={hovered ? colors.text : colors.muted} />
      </Pressable>
    </Link>
  );
}

export interface SidebarProps {
  title: string;
  sections: Section[];
  current: SectionId;
  health: Map<SectionId, SectionHealth>;
  links: HubLink[];
}

export function Sidebar({ title, sections, current, health, links }: SidebarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.sidebar,
        {
          width: metrics.sidebarWidth + insets.left,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingBottom: insets.bottom,
          backgroundColor: colors.sidebarBg,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={[styles.brand, { borderColor: colors.border }]}>
        <View style={[styles.logo, { backgroundColor: colors.accentStrong }]}>
          <Icon icon={Activity} size={15} color="#ffffff" />
        </View>
        <Text weight="600" numberOfLines={1} style={styles.title}>
          {title}
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View role="navigation" aria-label="Sections" style={styles.links}>
          {sections.map((section, index) => (
            <SectionLink
              key={section.id}
              section={section}
              shortcut={index + 1}
              active={section.id === current}
              health={health.get(section.id)}
            />
          ))}
        </View>
        {links.length > 0 && (
          <View
            role="navigation"
            aria-label="Services"
            style={[styles.links, styles.services, { borderColor: colors.border }]}
          >
            <Text color="muted" size={11} weight="500" style={styles.servicesLabel}>
              Services
            </Text>
            {links.map((link) => (
              <ServiceLink key={link.url} {...link} />
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: { borderRightWidth: 1 },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: 56,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  logo: {
    width: 26,
    height: 26,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { flexShrink: 1, letterSpacing: -0.2 },
  scroll: { flexGrow: 1 },
  links: { gap: 2, paddingVertical: 10, paddingHorizontal: 8 },
  link: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: metrics.controlRadius,
  },
  indicator: {
    position: "absolute",
    left: 0,
    top: 7,
    bottom: 7,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  shortcut: {
    marginLeft: "auto",
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 4,
  },
  services: { marginTop: "auto", paddingVertical: 14, borderTopWidth: 1 },
  servicesLabel: {
    paddingHorizontal: 10,
    paddingBottom: 6,
    textTransform: "uppercase",
    letterSpacing: 0.55,
  },
  service: { justifyContent: "space-between", minHeight: 32 },
});
