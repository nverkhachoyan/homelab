import { Camera, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Image, Platform, Pressable, StyleSheet, View } from "react-native";
import {
  Badge,
  Button,
  CardSkeleton,
  ChipGroup,
  type ChipOption,
  formatTimeAgo,
  Icon,
  metrics,
  Text,
  useTheme,
} from "../../../client/sdk";
import { mediaSource } from "./api";
import { describeEvent, type EventFilter, type FeedEvent } from "./events";

const FILTERS: ChipOption<EventFilter>[] = [
  { value: "all", label: "All" },
  { value: "doorbell", label: "Doorbell" },
  { value: "person", label: "Person" },
  { value: "car", label: "Car" },
];
const INITIAL_VISIBLE = 8;
const IS_IOS = Platform.OS === "ios";

interface EventCardProps {
  event: FeedEvent;
  cameraName: string;
  onOpen(): void;
}

function EventCard({ event, cameraName, onOpen }: EventCardProps) {
  const { colors } = useTheme();
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const { thumbnail } = event;
  return (
    <Pressable
      role="button"
      onPress={onOpen}
      style={({ pressed }) => [
        styles.card,
        {
          borderColor: colors.border,
          backgroundColor: pressed && !IS_IOS ? colors.surfaceHover : colors.surface,
          opacity: pressed && IS_IOS ? 0.5 : 1,
        },
      ]}
    >
      <View style={[styles.thumbnail, { backgroundColor: colors.surface2 }]}>
        {thumbnail && thumbnail !== failedImage ? (
          <Image
            source={mediaSource(thumbnail)}
            resizeMode="cover"
            onError={() => setFailedImage(thumbnail)}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <Icon icon={Camera} size={18} color={colors.muted} />
        )}
      </View>
      <View style={styles.main}>
        <Text size={13.5} weight="500" numberOfLines={1}>
          {describeEvent(event)}
        </Text>
        <Text color="muted" size={12} numberOfLines={1}>
          {cameraName} · {formatTimeAgo(event.startTime)}
        </Text>
      </View>
      {event.announced && <Badge tone="ok">Announced</Badge>}
      {IS_IOS && <Icon icon={ChevronRight} size={11} color={colors.muted} />}
    </Pressable>
  );
}

interface EventFeedProps {
  events: FeedEvent[];
  loading: boolean;
  filter: EventFilter;
  nameOf(camera: string): string;
  onFilter(filter: EventFilter): void;
  onOpen(event: FeedEvent): void;
}

export function EventFeed({ events, loading, filter, nameOf, onFilter, onOpen }: EventFeedProps) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? events : events.slice(0, INITIAL_VISIBLE);
  return (
    <>
      <ChipGroup
        label="Filter events by label"
        options={FILTERS}
        value={filter}
        onChange={(next) => {
          onFilter(next);
          setExpanded(false);
        }}
      />
      {visible.length > 0 && (
        <View style={styles.list}>
          {visible.map((event) => (
            <EventCard
              key={event.id}
              event={event}
              cameraName={nameOf(event.camera)}
              onOpen={() => onOpen(event)}
            />
          ))}
        </View>
      )}
      {events.length > INITIAL_VISIBLE && (
        <Button onPress={() => setExpanded((current) => !current)}>
          {expanded ? "Show less" : `Show all (${events.length})`}
        </Button>
      )}
      {events.length === 0 &&
        (loading ? (
          <CardSkeleton rows={3} />
        ) : (
          <Text color="muted" size={13}>
            {filter === "all"
              ? "New doorbell rings and detections will appear here."
              : `No recent ${filter} events.`}
          </Text>
        ))}
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: IS_IOS ? 12 : 8 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: IS_IOS ? undefined : 64,
    padding: IS_IOS ? 0 : 8,
    borderWidth: IS_IOS ? 0 : 1,
    borderRadius: metrics.controlRadius,
  },
  thumbnail: {
    width: 96,
    aspectRatio: 16 / 9,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: IS_IOS ? 10 : 5,
  },
  main: { flex: 1, minWidth: 0, gap: 2 },
});
