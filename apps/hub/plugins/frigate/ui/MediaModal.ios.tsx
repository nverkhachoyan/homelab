import { X } from "lucide-react-native";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, metrics, Text, useTheme } from "../../../client/sdk";
import type { MediaModalProps } from "./MediaModal";

const MAX_ZOOM = 5;

export function MediaModal({
  title,
  detail,
  immersive = false,
  onClose,
  children,
}: MediaModalProps) {
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const onPicture = immersive && styles.onPicture;

  const header = (
    <View style={styles.header}>
      <View style={styles.titles}>
        <Text
          role="heading"
          aria-level={2}
          size={16}
          weight="600"
          numberOfLines={1}
          style={onPicture}
        >
          {title}
        </Text>
        <Text color="muted" size={12.5} numberOfLines={1} style={onPicture}>
          {detail}
        </Text>
      </View>
      <Pressable
        role="button"
        aria-label="Close"
        hitSlop={6}
        onPress={onClose}
        style={({ pressed }) => [
          styles.close,
          {
            backgroundColor: immersive ? "rgba(120, 120, 128, 0.4)" : colors.surface2,
            opacity: pressed ? 0.6 : 1,
          },
        ]}
      >
        <Icon icon={X} size={14} color={immersive ? "#ffffff" : colors.textSecondary} />
      </Pressable>
    </View>
  );

  return (
    <Modal
      visible
      animationType={immersive ? "fade" : "slide"}
      presentationStyle={immersive ? "fullScreen" : "pageSheet"}
      allowSwipeDismissal={!immersive}
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      {immersive ? (
        <View role="dialog" aria-modal aria-label={title} style={styles.immersive}>
          <ScrollView
            centerContent
            minimumZoomScale={1}
            maximumZoomScale={MAX_ZOOM}
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={styles.zoomed}
          >
            {children}
          </ScrollView>
          <View style={[styles.overlay, { paddingTop: insets.top + 4 }]}>{header}</View>
        </View>
      ) : (
        <View
          role="dialog"
          aria-modal
          aria-label={title}
          style={[
            styles.sheet,
            {
              backgroundColor: scheme === "dark" ? colors.surface : colors.bg,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          {header}
          {children}
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, gap: 16, paddingTop: 16, paddingHorizontal: 16 },
  immersive: { flex: 1, backgroundColor: "#000000" },
  zoomed: { flex: 1 },
  overlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    pointerEvents: "box-none",
  },
  header: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: metrics.touchTarget },
  titles: { flex: 1, minWidth: 0, gap: 1 },
  onPicture: { color: "#ffffff" },
  close: {
    alignItems: "center",
    justifyContent: "center",
    width: 32,
    height: 32,
    borderRadius: 16,
  },
});
