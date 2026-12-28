import { Children, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useLayout } from "../hooks/useLayout";

export function Columns({ children }: { children: ReactNode }) {
  const { isWide, gap } = useLayout();
  const cells = Children.toArray(children);
  if (!isWide || cells.length < 2) return <View style={{ gap }}>{cells}</View>;
  return (
    <View style={[styles.columns, { gap }]}>
      {[0, 1].map((column) => (
        <View key={column} style={[styles.column, { gap }]}>
          {cells.filter((_, index) => index % 2 === column)}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "flex-start" },
  column: { flex: 1, minWidth: 0 },
});
