import { X } from "lucide-react-native";
import type { ReactNode } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Text, useTheme } from "../../../client/sdk";

export interface MediaModalProps {
  title: string;
  detail: string;
  /** Gives the whole screen to the picture, where the platform otherwise shows a sheet. */
  immersive?: boolean;
  onClose(): void;
  children: ReactNode;
}

export function MediaModal({ title, detail, onClose, children }: MediaModalProps) {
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
            paddingBottom: insets.bottom + 12,
            paddingLeft: insets.left + 12,
            paddingRight: insets.right + 12,
          },
        ]}
      >
        <View style={styles.header}>
          <View style={styles.titles}>
            <Text role="heading" aria-level={2} size={16} weight="600" numberOfLines={1}>
              {title}
            </Text>
            <Text color="muted" size={12.5} numberOfLines={1}>
              {detail}
            </Text>
          </View>
          <Button variant="ghost" icon={X} label="Close" onPress={onClose} />
        </View>
        {children}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 12 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  titles: { flex: 1, minWidth: 0, gap: 2 },
});
