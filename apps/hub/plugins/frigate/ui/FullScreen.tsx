import { X } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Modal, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../../../client/sdk";
import { RoundButton } from "./RoundButton";
import { useLandscape } from "./useLandscape";
import { Zoomable } from "./Zoomable";

const HIDE_CONTROLS_MS = 4_000;

interface FullScreenProps {
  title: string;
  status: ReactNode;
  controls: ReactNode;
  /** Turns phones sideways, which makes the picture as large as it can be. */
  landscape: boolean;
  /** Keeps the controls in view. */
  busy: boolean;
  /** Something to open on top. */
  sheet: ReactNode;
  onClose(): void;
  children: ReactNode;
}

export function FullScreen(props: FullScreenProps) {
  useLandscape(props.landscape);
  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={props.onClose}
    >
      {/* The page below does not notice when only the modal turns. */}
      <SafeAreaProvider>
        <Contents {...props} />
      </SafeAreaProvider>
    </Modal>
  );
}

function Contents({ title, status, controls, busy, sheet, onClose, children }: FullScreenProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [showsControls, setShowsControls] = useState(true);
  // Upright there is room for the controls below the picture.
  const canHide = width > height && !busy;

  useEffect(() => {
    if (!showsControls || !canHide) return;
    const timer = setTimeout(() => setShowsControls(false), HIDE_CONTROLS_MS);
    return () => clearTimeout(timer);
  }, [showsControls, canHide]);

  return (
    <View role="dialog" aria-modal aria-label={title} style={styles.screen}>
      <Zoomable onTap={() => setShowsControls((shown) => !shown)}>{children}</Zoomable>
      {(showsControls || !canHide) && (
        <>
          <View
            style={[
              styles.top,
              {
                paddingTop: Math.max(insets.top, 12),
                paddingLeft: Math.max(insets.left, 16),
                paddingRight: Math.max(insets.right, 16),
              },
            ]}
          >
            <RoundButton onPicture icon={X} size={40} label="Close" onPress={onClose} />
            <Text role="heading" size={16} weight="600" numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            {status}
          </View>
          <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) + 4 }]}>
            <View style={styles.controls}>{controls}</View>
          </View>
        </>
      )}
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000000" },
  top: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    pointerEvents: "box-none",
  },
  title: {
    flex: 1,
    color: "#ffffff",
    textShadowColor: "rgba(0, 0, 0, 0.6)",
    textShadowRadius: 4,
  },
  bottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    pointerEvents: "box-none",
  },
  controls: { width: "100%", maxWidth: 420 },
});
