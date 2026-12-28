import { Link } from "expo-router";
import { ChevronRight, type LucideIcon } from "lucide-react-native";
import { createContext, type ReactNode, useContext } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { useHover } from "../hooks/useHover";
import { mix } from "../lib/color";
import { type SectionId, sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { TextOrNode } from "./Text";

export const TileSectionContext = createContext<SectionId>("overview");

/** Sizes the tile itself, so a tile that renders nothing leaves no hole in the grid. */
export const TileCellContext = createContext<ViewStyle | null>(null);

export interface TileProps {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "warn" | "err" | "accent";
  section?: SectionId;
  onPress?(): void;
}

export function Tile({ icon: Icon, label, value, detail, tone, section, onPress }: TileProps) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  const surroundingSection = useContext(TileSectionContext);
  const cell = useContext(TileCellContext);

  const borderTone = tone === "warn" || tone === "err" ? tone : undefined;
  const borderColor = borderTone
    ? mix(colors[borderTone], colors.border, 0.42)
    : hovered
      ? colors.borderStrong
      : colors.border;

  const tile = (
    <Pressable
      {...hoverProps}
      onPress={onPress}
      role={onPress ? "button" : "link"}
      style={StyleSheet.flatten([
        styles.tile,
        {
          backgroundColor: hovered ? colors.surfaceHover : colors.surface,
          borderColor,
          boxShadow: colors.shadowCard,
        },
      ])}
    >
      <View style={styles.head}>
        <View style={styles.label}>
          <Icon size={13} color={colors.muted} />
          <TextOrNode color="muted" size={11.5} weight="500" numberOfLines={1} style={styles.caps}>
            {label}
          </TextOrNode>
        </View>
        <ChevronRight size={13} color={colors.muted} opacity={hovered ? 1 : 0.4} />
      </View>
      <TextOrNode
        color={tone ?? "text"}
        size={20}
        weight="600"
        numberOfLines={1}
        style={styles.value}
      >
        {value}
      </TextOrNode>
      <View style={styles.detail}>
        <TextOrNode color="muted" size={12} numberOfLines={1}>
          {typeof detail === "string" ? detail.charAt(0).toUpperCase() + detail.slice(1) : detail}
        </TextOrNode>
      </View>
    </Pressable>
  );

  return (
    <View style={[styles.cell, cell]}>
      {onPress ? (
        tile
      ) : (
        <Link href={sectionHref(section ?? surroundingSection)} asChild>
          {tile}
        </Link>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cell: { minWidth: 0, flexDirection: "row" },
  tile: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: metrics.radius,
  },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 2,
  },
  label: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  caps: { textTransform: "uppercase", letterSpacing: 0.46, flexShrink: 1 },
  value: { letterSpacing: -0.4, lineHeight: 24, fontVariant: ["tabular-nums"] },
  detail: { minHeight: 17 },
});
