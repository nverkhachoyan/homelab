import { ChevronRight } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { metrics, separatorWidth, useTheme } from "../theme";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { Text } from "./Text";

export interface SheetRowProps {
  title: string;
  /** What is set there, so that a look is often enough. */
  value?: string | false | null;
  children: ReactNode;
}

/** The last line of a card, which opens what is rarely needed on a screen of its own. */
export function SheetRow({ title, value, children }: SheetRowProps) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        role="button"
        aria-expanded={open}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.row,
          { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
        ]}
      >
        <Text size={13.5}>{title}</Text>
        <View style={styles.value}>
          {value && (
            <Text color="muted" size={13} numberOfLines={1} style={styles.text}>
              {value}
            </Text>
          )}
          <Icon icon={ChevronRight} size={Platform.OS === "ios" ? 11 : 15} color={colors.muted} />
        </View>
      </Pressable>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          {children}
        </Sheet>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: metrics.touchTarget,
    paddingTop: 8,
    borderTopWidth: separatorWidth,
  },
  value: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  text: { flexShrink: 1 },
});
