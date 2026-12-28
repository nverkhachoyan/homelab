import { Children, isValidElement, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { separatorWidth, useTheme } from "../theme";
import { Text } from "./Text";

export function List({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View>
      {Children.toArray(children).map((child, index, { length }) => (
        <View
          key={isValidElement(child) ? child.key : index}
          style={{
            borderColor: colors.border,
            borderTopWidth: index === 0 ? 0 : separatorWidth,
            paddingTop: index === 0 ? 0 : 10,
            paddingBottom: index === length - 1 ? 0 : 10,
          }}
        >
          {child}
        </View>
      ))}
    </View>
  );
}

export interface ListRowProps {
  title: string;
  detail?: string | false | null;
  trailing?: ReactNode;
  children?: ReactNode;
}

export function ListRow({ title, detail, trailing, children }: ListRowProps) {
  return (
    <View style={styles.row}>
      <View style={styles.main}>
        <Text size={13.5} weight="500">
          {title}
        </Text>
        {detail ? (
          <Text color="muted" size={12}>
            {detail}
          </Text>
        ) : null}
        {children}
      </View>
      {trailing}
    </View>
  );
}

export function InlineMeters({ children }: { children: ReactNode }) {
  return <View style={styles.meters}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  meters: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 12,
    rowGap: 4,
    marginTop: 2,
  },
});
