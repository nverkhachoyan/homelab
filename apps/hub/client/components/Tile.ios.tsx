import { Link } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useContext } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { mix } from "../lib/color";
import { sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import { TextOrNode } from "./Text";
import type { TileProps } from "./Tile";
import { TileCellContext, TileSectionContext } from "./tileContext";

export function Tile({ icon, label, value, detail, tone, section, onPress }: TileProps) {
  const { colors } = useTheme();
  const surroundingSection = useContext(TileSectionContext);
  const cell = useContext(TileCellContext);

  const tile = (
    <Pressable onPress={onPress} role={onPress ? "button" : "link"} style={styles.target}>
      {({ pressed }) => (
        <View
          style={[
            styles.tile,
            {
              backgroundColor: tone ? mix(colors[tone], colors.surface, 0.07) : colors.surface,
              opacity: pressed ? 0.6 : 1,
            },
          ]}
        >
          <View style={styles.head}>
            <Icon icon={icon} size={14} color={tone ? colors[tone] : colors.accent} />
            <TextOrNode
              color="muted"
              size={12.5}
              weight="600"
              numberOfLines={1}
              style={styles.label}
            >
              {label}
            </TextOrNode>
            <Icon icon={ChevronRight} size={10} color={colors.muted} opacity={0.6} />
          </View>
          <View>
            <TextOrNode
              color={tone ?? "text"}
              size={20}
              weight="700"
              numberOfLines={1}
              style={styles.value}
            >
              {value}
            </TextOrNode>
            <View style={styles.detail}>
              <TextOrNode color="muted" size={12} numberOfLines={1}>
                {typeof detail === "string"
                  ? detail.charAt(0).toUpperCase() + detail.slice(1)
                  : detail}
              </TextOrNode>
            </View>
          </View>
        </View>
      )}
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
  target: { flex: 1, minWidth: 0 },
  tile: {
    flex: 1,
    gap: 12,
    padding: 14,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
  },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  label: { flex: 1 },
  value: { fontVariant: ["tabular-nums"] },
  detail: { minHeight: 18 },
});
