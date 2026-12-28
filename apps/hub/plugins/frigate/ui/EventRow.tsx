import { Camera, ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Image, Platform, Pressable, StyleSheet, View } from "react-native";
import { Badge, formatTime, Icon, metrics, Text, useTheme } from "../../../client/sdk";
import { mediaSource } from "./api";
import { describeLength } from "./EventDetails";
import { eventColor } from "./eventColor";
import { describeEvent, type FeedEvent } from "./events";

const IS_IOS = Platform.OS === "ios";

export function EventRow({ event, onOpen }: { event: FeedEvent; onOpen(): void }) {
  const { colors } = useTheme();
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const { thumbnail } = event;
  const length = describeLength(event);
  return (
    <Pressable
      role="button"
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed && !IS_IOS ? colors.surfaceHover : "transparent",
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
        <View style={styles.title}>
          <View style={[styles.dot, { backgroundColor: eventColor(event, colors) }]} />
          <Text size={14} weight="600" numberOfLines={1} style={styles.name}>
            {describeEvent(event)}
          </Text>
        </View>
        <Text color="muted" size={12.5} numberOfLines={1}>
          {[formatTime(event.startTime), length].filter(Boolean).join(" · ")}
        </Text>
      </View>
      {event.announced && <Badge tone="ok">Announced</Badge>}
      <Icon icon={ChevronRight} size={IS_IOS ? 11 : 16} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 72,
    borderRadius: metrics.controlRadius,
  },
  thumbnail: {
    width: 80,
    aspectRatio: 4 / 3,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: IS_IOS ? 10 : 6,
  },
  main: { flex: 1, minWidth: 0, gap: 3 },
  title: { flexDirection: "row", alignItems: "center", gap: 7 },
  name: { flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
