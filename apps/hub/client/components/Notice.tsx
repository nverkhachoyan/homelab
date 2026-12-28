import { StyleSheet, View } from "react-native";
import { withAlpha } from "../lib/color";
import { metrics, useTheme } from "../theme";
import { Text } from "./Text";

export function ErrorNotice({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <View
      role="alert"
      style={[
        styles.notice,
        { backgroundColor: colors.errSoft, borderColor: withAlpha(colors.err, 0.35) },
      ]}
    >
      <Text color="err" size={13}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
});
