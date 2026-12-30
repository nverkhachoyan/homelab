import {
  Aperture,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../client/sdk";
import { RoundButton } from "./RoundButton";

const SKIP_S = 10;

interface PlaybackControlsProps {
  paused: boolean;
  onPaused(paused: boolean): void;
  onStep(seconds: number): void;
  /** Null when there is no event on that side. */
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  onPicture?: boolean;
}

export function PlaybackControls({
  paused,
  onPaused,
  onStep,
  onPrevious,
  onNext,
  onPicture = false,
}: PlaybackControlsProps) {
  const captioned = { size: 52, onPicture };
  return (
    <View style={styles.row}>
      <RoundButton
        {...captioned}
        icon={SkipBack}
        label="Previous event"
        caption="Previous"
        disabled={!onPrevious}
        onPress={() => onPrevious?.()}
      />
      <RoundButton
        {...captioned}
        icon={RotateCcw}
        mark="10"
        label="Back 10 seconds"
        caption="10 sec"
        onPress={() => onStep(-SKIP_S)}
      />
      <RoundButton
        size={68}
        onPicture={onPicture}
        tone="accent"
        icon={paused ? Play : Pause}
        label={paused ? "Play" : "Pause"}
        caption={paused ? "Play" : "Pause"}
        onPress={() => onPaused(!paused)}
      />
      <RoundButton
        {...captioned}
        icon={RotateCw}
        mark="10"
        label="Forward 10 seconds"
        caption="10 sec"
        onPress={() => onStep(SKIP_S)}
      />
      <RoundButton
        {...captioned}
        icon={SkipForward}
        label="Next event"
        caption="Next"
        disabled={!onNext}
        onPress={() => onNext?.()}
      />
    </View>
  );
}

interface PictureButtonsProps {
  sound: boolean;
  onSound(on: boolean): void;
  onSnapshot(): void;
  /** Only where the picture fills the screen, as there is a larger button otherwise. */
  onLive?(): void;
  /** Left out where the picture already fills the screen. */
  onFullscreen?(): void;
}

/** What the live controls have below the picture lies on it while a recording plays. */
export function PictureButtons({
  sound,
  onSound,
  onSnapshot,
  onLive,
  onFullscreen,
}: PictureButtonsProps) {
  const shared = { onPicture: true, size: 44 };
  return (
    <View style={styles.onPicture}>
      {onLive && (
        <Pressable
          role="button"
          onPress={onLive}
          style={({ pressed }) => [styles.live, { opacity: pressed ? 0.6 : 1 }]}
        >
          <View style={styles.dot} />
          <Text size={14} weight="600" style={styles.white}>
            Back to live
          </Text>
        </Pressable>
      )}
      <RoundButton
        {...shared}
        icon={sound ? Volume2 : VolumeX}
        label={sound ? "Turn sound off" : "Turn sound on"}
        pressed={sound}
        onPress={() => onSound(!sound)}
      />
      <RoundButton {...shared} icon={Aperture} label="Take a snapshot" onPress={onSnapshot} />
      {onFullscreen && (
        <RoundButton {...shared} icon={Maximize2} label="Full screen" onPress={onFullscreen} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-evenly" },
  onPicture: { flexDirection: "row", gap: 8 },
  live: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: "rgba(72, 72, 78, 0.72)",
  },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: "#ff453a" },
  white: { color: "#ffffff" },
});
