import { Camera, ChevronRight, Play } from "lucide-react-native";
import { useState } from "react";
import { Image, Platform, Pressable, StyleSheet, View } from "react-native";
import { formatRunTime, Icon, metrics, Text, useTheme } from "../../../client/sdk";
import { mediaSource } from "./api";
import { eventColor } from "./eventColor";
import { clockLabel } from "./history";
import { describeMoment, type Moment } from "./moments";

const IS_IOS = Platform.OS === "ios";

function describeLength({ start, end, main }: Moment): string | null {
  if (!main.recorded) return null;
  if (end === null) return "Happening now";
  return formatRunTime(Math.max(1, Math.round(end - start)));
}

interface MomentRowProps {
  moment: Moment;
  /** Whether it is on screen right now. */
  playing: boolean;
  onOpen(): void;
}

export function MomentRow({ moment, playing, onOpen }: MomentRowProps) {
  const { colors } = useTheme();
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const { main, hasVideo, start } = moment;
  const { thumbnail } = main;
  const announced = moment.events.some((event) => event.announced);
  const details = [
    clockLabel(start * 1000),
    describeLength(moment),
    main.recorded && !hasVideo && moment.end !== null && "Picture only",
    announced && "Announced",
  ];
  return (
    <Pressable
      role="button"
      accessibilityState={{ selected: playing }}
      accessibilityHint={hasVideo ? "Plays the video" : "Shows the picture"}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: playing
            ? colors.accentSoft
            : pressed && !IS_IOS
              ? colors.surfaceHover
              : "transparent",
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
          <Icon icon={Camera} size={20} color={colors.muted} />
        )}
        {hasVideo && (
          <View style={styles.play}>
            <Icon icon={Play} size={11} color="#ffffff" />
          </View>
        )}
      </View>
      <View style={styles.main}>
        <View style={styles.title}>
          <View style={[styles.dot, { backgroundColor: eventColor(main, colors) }]} />
          <Text size={15} weight="600" numberOfLines={2} style={styles.name}>
            {describeMoment(moment)}
          </Text>
        </View>
        <Text color={playing ? "accent" : "muted"} size={13} numberOfLines={2}>
          {playing ? "Playing now" : details.filter(Boolean).join(" · ")}
        </Text>
      </View>
      <Icon icon={ChevronRight} size={IS_IOS ? 11 : 16} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 88,
    marginHorizontal: -8,
    padding: 8,
    borderRadius: metrics.controlRadius,
    borderCurve: "continuous",
  },
  thumbnail: {
    width: 96,
    height: 72,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: IS_IOS ? 12 : 8,
    borderCurve: "continuous",
  },
  play: {
    position: "absolute",
    left: 5,
    bottom: 5,
    alignItems: "center",
    justifyContent: "center",
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
  },
  main: { flex: 1, minWidth: 0, gap: 4 },
  title: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
