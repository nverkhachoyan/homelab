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
import { StyleSheet, View } from "react-native";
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
  const captioned = { size: 48, onPicture };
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
        label="Back 10 seconds"
        caption="10 sec"
        onPress={() => onStep(-SKIP_S)}
      />
      <RoundButton
        size={64}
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
  /** Left out where the picture already fills the screen. */
  onFullscreen?(): void;
}

/** What the live controls have below the picture lies on it while a recording plays. */
export function PictureButtons({ sound, onSound, onSnapshot, onFullscreen }: PictureButtonsProps) {
  const shared = { onPicture: true, size: 36 };
  return (
    <View style={styles.onPicture}>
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
});
