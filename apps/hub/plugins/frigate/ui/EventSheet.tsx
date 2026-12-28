import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Image, Platform, StyleSheet, View } from "react-native";
import { Button, formatWhen, metrics, Text } from "../../../client/sdk";
import { mediaSource } from "./api";
import { CameraPlayer } from "./CameraPlayer";
import { EventDetails } from "./EventDetails";
import { describeEvent, type FeedEvent, timelinePath } from "./events";
import { FittedFrame } from "./FittedFrame";
import { LoadingOverlay, MessageOverlay } from "./Frame";
import type { MediaFile } from "./files";
import { fileName, neighborsOf } from "./history";
import { MediaActions } from "./MediaActions";
import { MediaModal } from "./MediaModal";

type Shown = "recording" | "clip" | "picture";

/** What to try, best first. */
function listSources({ recorded, clip }: FeedEvent): Shown[] {
  // Frigate makes clips while sending them, without the ranges that iOS needs.
  const playsClips = Platform.OS !== "ios";
  return [
    ...(recorded ? (["recording"] as const) : []),
    ...(clip && playsClips ? (["clip"] as const) : []),
    "picture",
  ];
}

function EventPicture({ event }: { event: FeedEvent }) {
  const image = event.snapshot ?? event.thumbnail;
  const [failed, setFailed] = useState(false);
  if (!image || failed) {
    return <MessageOverlay message="There is no picture or recording of this event." />;
  }
  return (
    <Image
      source={mediaSource(image)}
      alt={describeEvent(event)}
      aria-label={describeEvent(event)}
      resizeMode="contain"
      onError={() => setFailed(true)}
      style={StyleSheet.absoluteFill}
    />
  );
}

/** Plays what there is of an event, starting over with every new one. */
function EventMedia({ event, aspectRatio }: { event: FeedEvent; aspectRatio: number | null }) {
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [timeline] = useState(() => timelinePath(event, Date.now()));
  const shown = listSources(event)[attempt];
  const fallBack = () => {
    setReady(false);
    setAttempt(attempt + 1);
  };
  return (
    <View style={styles.media}>
      <View style={styles.frame}>
        <FittedFrame aspectRatio={aspectRatio} maxHeightShare={0.6}>
          {shown === "picture" ? (
            <EventPicture event={event} />
          ) : (
            <>
              <CameraPlayer
                key={shown}
                controls
                source={mediaSource(shown === "clip" && event.clip ? event.clip : timeline)}
                kind={shown === "clip" ? "mp4" : "hls"}
                label={`Recording: ${describeEvent(event)}`}
                onReady={() => setReady(true)}
                onError={fallBack}
              />
              {!ready && (
                <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                  {event.snapshot && <EventPicture event={event} />}
                  <LoadingOverlay />
                </View>
              )}
            </>
          )}
        </FittedFrame>
      </View>
      {shown === "picture" && event.recorded && (
        <Text role="status" color="muted" size={12.5} style={styles.hint}>
          {event.endTime
            ? "There is no recording of this event any more."
            : "This is still being recorded. Open it again in a moment to watch it."}
        </Text>
      )}
    </View>
  );
}

function fileOf(event: FeedEvent): { file: MediaFile | null; what: "clip" | "picture" } {
  const started = Date.parse(event.startTime);
  const { camera, clip, snapshot, endTime } = event;
  if (clip) {
    const name = fileName(camera, started, "mp4");
    return { what: "clip", file: endTime ? { path: clip, name, type: "video/mp4" } : null };
  }
  const name = fileName(camera, started, "jpg");
  return { what: "picture", file: snapshot ? { path: snapshot, name, type: "image/jpeg" } : null };
}

interface EventSheetProps {
  event: FeedEvent;
  /** The list it was opened from, newest first. */
  events: FeedEvent[];
  cameraName: string;
  aspectRatio: number | null;
  onOpen(event: FeedEvent): void;
  onClose(): void;
}

export function EventSheet({
  event,
  events,
  cameraName,
  aspectRatio,
  onOpen,
  onClose,
}: EventSheetProps) {
  const { newer, older } = neighborsOf(events, event.id);
  const { file, what } = fileOf(event);
  return (
    <MediaModal
      title={describeEvent(event)}
      detail={`${cameraName} · ${formatWhen(event.startTime)}`}
      onClose={onClose}
    >
      <EventMedia key={event.id} event={event} aspectRatio={aspectRatio} />
      {(older || newer) && (
        <View style={styles.neighbors}>
          <View style={styles.neighbor}>
            <Button icon={ChevronLeft} disabled={!older} onPress={() => older && onOpen(older)}>
              Previous
            </Button>
          </View>
          <View style={styles.neighbor}>
            <Button icon={ChevronRight} disabled={!newer} onPress={() => newer && onOpen(newer)}>
              Next
            </Button>
          </View>
        </View>
      )}
      <MediaActions key={`actions-${event.id}`} file={file} what={what} />
      <EventDetails event={event} cameraName={cameraName} />
    </MediaModal>
  );
}

const styles = StyleSheet.create({
  media: { gap: 8 },
  frame: { overflow: "hidden", borderRadius: metrics.controlRadius },
  hint: { textAlign: "center" },
  neighbors: { flexDirection: "row", gap: 10 },
  neighbor: { flex: 1 },
});
