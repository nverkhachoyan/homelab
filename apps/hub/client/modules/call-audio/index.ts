import { requireOptionalNativeModule } from "expo";

/** Whether a live stream may play, and whether the microphone is in use as well. */
export type CallAudioMode = "off" | "listen" | "talk";

const native = requireOptionalNativeModule<{ setMode(mode: CallAudioMode): Promise<void> }>(
  "CallAudio",
);

/** Sends the sound of live streams to the speaker. Does nothing on web and in Expo Go. */
export async function setCallAudio(mode: CallAudioMode): Promise<void> {
  await native?.setMode(mode);
}
