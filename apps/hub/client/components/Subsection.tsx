import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { separatorWidth, useTheme } from "../theme";
import { Text } from "./Text";

export function Subsection({ label, children }: { label?: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.subsection, { borderColor: colors.border }]}>
      {label && (
        <Text color="muted" size={12} weight="500">
          {label}
        </Text>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  subsection: { gap: 12, paddingTop: 14, borderTopWidth: separatorWidth },
});
