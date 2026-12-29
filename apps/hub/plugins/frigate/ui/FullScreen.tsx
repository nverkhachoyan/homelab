import { X } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Modal,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../../../client/sdk";
import { RoundButton } from "./RoundButton";
import { useLandscape } from "./useLandscape";
import { Zoomable } from "./Zoomable";

const HIDE_CONTROLS_MS = 5_000;

interface FullScreenProps {
  title: string;
  status: ReactNode;
  controls: ReactNode;
  /** Goes above the controls, from edge to edge. */
  timeline?: ReactNode;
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
  // Turning before the modal is there makes iPhones turn back and forth.
  const [isShown, setIsShown] = useState(false);
  useLandscape(props.landscape && isShown);
  return (
    <Modal
      visible
      onShow={() => setIsShown(true)}
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={props.onClose}
    >
      {/* Modals are outside of the root view that the app has. */}
      <GestureHandlerRootView style={styles.screen}>
        {/* The page below does not notice when only the modal turns. */}
        <SafeAreaProvider>
          <Contents {...props} />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Controls that are hidden cannot be found by ear. */
function useScreenReader(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    // Browsers do not tell, and React Native for the web then says yes.
    if (Platform.OS === "web") return;
    AccessibilityInfo.isScreenReaderEnabled().then(setEnabled, () => {});
    const listener = AccessibilityInfo.addEventListener("screenReaderChanged", setEnabled);
    return () => listener.remove();
  }, []);
  return enabled;
}

function Contents({
  title,
  status,
  controls,
  timeline,
  busy,
  sheet,
  onClose,
  children,
}: FullScreenProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [showsControls, setShowsControls] = useState(true);
  const [touchedAt, setTouchedAt] = useState(0);
  const hasScreenReader = useScreenReader();
  // Upright there is room for the controls below the picture.
  const canHide = width > height && !busy && !hasScreenReader;

  // biome-ignore lint/correctness/useExhaustiveDependencies: every touch of a control starts over.
  useEffect(() => {
    if (!showsControls || !canHide) return;
    const timer = setTimeout(() => setShowsControls(false), HIDE_CONTROLS_MS);
    return () => clearTimeout(timer);
  }, [showsControls, canHide, touchedAt]);
  const keepControls = () => setTouchedAt(Date.now());

  return (
    <View role="dialog" aria-modal aria-label={title} style={styles.screen}>
      <Zoomable onTap={() => setShowsControls((shown) => !shown)}>{children}</Zoomable>
      {(showsControls || !canHide) && (
        <>
          <View
            onTouchStart={keepControls}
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
            <View style={styles.titleRoom}>
              <View style={styles.title}>
                <Text
                  role="heading"
                  size={16}
                  weight="600"
                  numberOfLines={1}
                  style={styles.titleText}
                >
                  {title}
                </Text>
              </View>
            </View>
            {status}
          </View>
          <View
            onTouchStart={keepControls}
            style={[
              styles.bottom,
              timeline ? styles.shade : null,
              { paddingBottom: Math.max(insets.bottom, 16) + 4 },
            ]}
          >
            {timeline && <View style={styles.timeline}>{timeline}</View>}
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
  titleRoom: { flex: 1, alignItems: "flex-start", pointerEvents: "none" },
  title: {
    maxWidth: "100%",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  titleText: { color: "#ffffff" },
  bottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: "center",
    pointerEvents: "box-none",
  },
  shade: { paddingTop: 10, backgroundColor: "rgba(0, 0, 0, 0.55)" },
  timeline: { alignSelf: "stretch", marginBottom: 8 },
  controls: { width: "100%", maxWidth: 420 },
});
