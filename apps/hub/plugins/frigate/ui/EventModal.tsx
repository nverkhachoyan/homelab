import { useState } from "react";
import { Image, Platform, StyleSheet, useWindowDimensions } from "react-native";
import { formatWhen, SegmentedControl, type SegmentedOption, Text } from "../../../client/sdk";
import { mediaSource } from "./api";
import { CameraPlayer } from "./CameraPlayer";
import { EventDetails } from "./EventDetails";
import { describeEvent, type FeedEvent, timelinePath } from "./events";
import { Frame, MessageOverlay } from "./Frame";
import { MediaModal } from "./MediaModal";

type View = "clip" | "timeline" | "snapshot";

function listViews({ clip, recorded, snapshot }: FeedEvent): SegmentedOption<View>[] {
  return [
    ...(clip ? [{ value: "clip" as const, label: "Clip" }] : []),
    ...(recorded ? [{ value: "timeline" as const, label: "Timeline" }] : []),
    ...(snapshot ? [{ value: "snapshot" as const, label: "Snapshot" }] : []),
  ];
}

function firstView({ clip, recorded, snapshot }: FeedEvent): View {
  // Frigate makes clips while sending them, without the ranges that iOS needs.
  if (clip) return Platform.OS === "ios" ? "timeline" : "clip";
  return snapshot || !recorded ? "snapshot" : "timeline";
}

interface EventModalProps {
  event: FeedEvent;
  cameraName: string;
  onClose(): void;
}

export function EventModal({ event, cameraName, onClose }: EventModalProps) {
  const [view, setView] = useState<View>(() => firstView(event));
  const [clipFailed, setClipFailed] = useState(false);
  const [timeline] = useState(() => timelinePath(event, Date.now()));
  const { width, height } = useWindowDimensions();
  const isSheet = Platform.OS === "ios" && height > width;
  const views = listViews(event);
  const title = describeEvent(event);

  return (
    <MediaModal
      title={title}
      detail={`${cameraName} · ${formatWhen(event.startTime)}`}
      onClose={onClose}
    >
      {views.length > 1 && (
        <SegmentedControl
          label="What to show"
          options={views}
          value={view}
          onChange={(next) => {
            setView(next);
            setClipFailed(false);
          }}
        />
      )}
      {clipFailed && (
        <Text role="status" color="muted" size={12}>
          The clip could not be played, so this is the recording from that time.
        </Text>
      )}
      <Frame fill={!isSheet}>
        {view === "clip" && event.clip && (
          <CameraPlayer
            source={mediaSource(event.clip)}
            kind="mp4"
            label={`Clip: ${title}`}
            onError={() => {
              setClipFailed(true);
              setView("timeline");
            }}
          />
        )}
        {view === "timeline" && (
          <CameraPlayer source={mediaSource(timeline)} kind="hls" label={`Recording: ${title}`} />
        )}
        {view === "snapshot" &&
          (event.snapshot ? (
            <Image
              source={mediaSource(event.snapshot)}
              alt={`Snapshot: ${title}`}
              aria-label={`Snapshot: ${title}`}
              resizeMode="contain"
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <MessageOverlay message="There is no picture or recording of this event." />
          ))}
      </Frame>
      {isSheet && <EventDetails event={event} cameraName={cameraName} />}
    </MediaModal>
  );
}
