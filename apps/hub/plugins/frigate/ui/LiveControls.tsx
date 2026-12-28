import { Aperture, Maximize2, Mic, Volume2, VolumeX } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../client/sdk";
import { RoundButton } from "./RoundButton";
import { isMicrophoneInUse, TALK_PROBLEMS } from "./talkStatus";
import type { Talk } from "./useTalk";

export interface LiveControlsProps {
  /** Null if this person may not talk, or the camera cannot. */
  talk: Talk | null;
  sound: boolean;
  /** False when the camera is known not to send sound. */
  hasSound: boolean;
  onPicture?: boolean;
  onSound(on: boolean): void;
  onSnapshot(): void;
  /** Left out where the picture already fills the screen. */
  onFullscreen?(): void;
}

export function LiveControls({
  talk,
  sound,
  hasSound,
  onPicture = false,
  onSound,
  onSnapshot,
  onFullscreen,
}: LiveControlsProps) {
  const shared = { onPicture, size: 48 };
  return (
    <View style={styles.controls}>
      <View style={styles.row}>
        <RoundButton
          {...shared}
          icon={sound && hasSound ? Volume2 : VolumeX}
          label={sound ? "Turn sound off" : "Turn sound on"}
          caption={!hasSound ? "No sound" : sound ? "Sound on" : "Sound off"}
          pressed={sound}
          disabled={!hasSound}
          onPress={() => onSound(!sound)}
        />
        {talk && <TalkButton talk={talk} onPicture={onPicture} />}
        <RoundButton
          {...shared}
          icon={Aperture}
          label="Take a snapshot"
          caption="Snapshot"
          onPress={onSnapshot}
        />
        {onFullscreen && (
          <RoundButton
            {...shared}
            icon={Maximize2}
            label="Full screen"
            caption="Full screen"
            onPress={onFullscreen}
          />
        )}
      </View>
      {talk && <TalkNotice talk={talk} onPicture={onPicture} />}
    </View>
  );
}

function TalkButton({
  talk: { state, start, stop },
  onPicture,
}: {
  talk: Talk;
  onPicture: boolean;
}) {
  const { phase } = state;
  const caption = { idle: "Talk", asking: "Allow…", connecting: "Connecting", on: "Stop" }[phase];
  return (
    <RoundButton
      icon={Mic}
      label={phase === "idle" ? "Talk through the doorbell" : "Stop talking"}
      caption={caption}
      size={64}
      tone={isMicrophoneInUse(state) ? "danger" : "accent"}
      pressed={phase !== "idle"}
      busy={phase === "asking" || phase === "connecting"}
      onPicture={onPicture}
      onPress={phase === "idle" ? start : stop}
    />
  );
}

function TalkNotice({ talk: { state }, onPicture }: { talk: Talk; onPicture: boolean }) {
  if (isMicrophoneInUse(state)) {
    return (
      <View role="status" style={styles.micOn}>
        <View style={styles.dot} />
        <Text size={13} weight="600" style={styles.white}>
          {state.phase === "on"
            ? "Your microphone is on. They can hear you."
            : "Your microphone is on. Connecting to the doorbell…"}
        </Text>
      </View>
    );
  }
  if (!state.problem) return null;
  return (
    <Text role="alert" size={12.5} color="err" style={[styles.problem, onPicture && styles.white]}>
      {TALK_PROBLEMS[state.problem]}
    </Text>
  );
}

const styles = StyleSheet.create({
  controls: { gap: 12 },
  row: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-evenly" },
  micOn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: "#e5383b",
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#ffffff" },
  white: { color: "#ffffff" },
  problem: { textAlign: "center" },
});
