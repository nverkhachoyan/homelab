import { X } from "lucide-react-native";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { metrics, useTheme } from "../theme";
import { Icon } from "./Icon";
import type { SheetProps } from "./Sheet";
import { Text } from "./Text";

export function Sheet({ title, detail, onClose, children }: SheetProps) {
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      <View
        role="dialog"
        aria-modal
        aria-label={title}
        style={[styles.sheet, { backgroundColor: scheme === "dark" ? colors.surface : colors.bg }]}
      >
        <View style={styles.header}>
          <View style={styles.titles}>
            <Text role="heading" aria-level={2} size={16} weight="600" numberOfLines={1}>
              {title}
            </Text>
            {detail && (
              <Text color="muted" size={12.5} numberOfLines={1}>
                {detail}
              </Text>
            )}
          </View>
          <Pressable
            role="button"
            aria-label="Close"
            hitSlop={6}
            onPress={onClose}
            style={({ pressed }) => [
              styles.close,
              { backgroundColor: colors.surface2, opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Icon icon={X} size={14} color={colors.textSecondary} />
          </Pressable>
        </View>
        <ScrollView
          alwaysBounceVertical={false}
          contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) }]}
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, gap: 14, paddingTop: 16 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: metrics.touchTarget,
    paddingHorizontal: 16,
  },
  titles: { flex: 1, minWidth: 0, gap: 1 },
  close: {
    alignItems: "center",
    justifyContent: "center",
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  content: { gap: 16, paddingHorizontal: 16 },
});
