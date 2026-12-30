import { X } from "lucide-react-native";
import type { ReactNode } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme";
import { Button } from "./Button";
import { Text } from "./Text";

export interface SheetProps {
  title: string;
  detail?: string;
  onClose(): void;
  children: ReactNode;
}

const MAX_WIDTH = 860;

export function Sheet({ title, detail, onClose, children }: SheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      <View
        role="dialog"
        aria-modal
        aria-label={title}
        style={[
          styles.screen,
          {
            backgroundColor: colors.bg,
            paddingTop: insets.top + 12,
            paddingLeft: insets.left + 14,
            paddingRight: insets.right + 14,
          },
        ]}
      >
        <View style={[styles.width, styles.header]}>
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
          <Button variant="ghost" icon={X} label="Close" onPress={onClose} />
        </View>
        <ScrollView
          contentContainerStyle={[
            styles.width,
            styles.content,
            { paddingBottom: insets.bottom + 16 },
          ]}
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 12 },
  width: { width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  titles: { flex: 1, minWidth: 0, gap: 2 },
  content: { gap: 16 },
});
