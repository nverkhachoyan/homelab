import { useRef } from "react";
import { Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet } from "react-native";
import { haptics, metrics, Text, useTheme } from "../../../client/sdk";
import { type Day, dayLabel } from "./history";

const IS_IOS = Platform.OS === "ios";

interface DayStripProps {
  /** The newest day first. */
  days: Day[];
  /** Days before today. */
  value: number;
  onChange(ago: number): void;
}

/** A row of days with today at the end, where the scroll starts. */
export function DayStrip({ days, value, onChange }: DayStripProps) {
  const { colors } = useTheme();
  const scroller = useRef<ScrollViewInstance>(null);
  const touched = useRef(false);
  const showToday = () => {
    if (!touched.current) scroller.current?.scrollToEnd({ animated: false });
  };
  return (
    <ScrollView
      ref={scroller}
      horizontal
      role="radiogroup"
      aria-label="Day"
      showsHorizontalScrollIndicator={false}
      onContentSizeChange={showToday}
      onLayout={showToday}
      onScrollBeginDrag={() => {
        touched.current = true;
      }}
      style={styles.strip}
      contentContainerStyle={styles.days}
    >
      {days.toReversed().map((day) => {
        const selected = day.ago === value;
        const date = new Date(day.start);
        const color = selected ? styles.selected : undefined;
        return (
          <Pressable
            key={day.ago}
            role="radio"
            aria-checked={selected}
            aria-label={dayLabel(day)}
            onPress={() => {
              if (selected) return;
              touched.current = true;
              haptics.selection();
              onChange(day.ago);
            }}
            style={({ pressed }) => [
              styles.day,
              {
                backgroundColor: selected ? colors.accentStrong : colors.surface2,
                opacity: pressed ? 0.6 : 1,
              },
            ]}
          >
            <Text size={11} color="muted" weight="500" style={color}>
              {day.ago === 0 ? "Today" : date.toLocaleDateString([], { weekday: "short" })}
            </Text>
            <Text size={16} weight="600" style={[styles.number, color]}>
              {date.getDate()}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const PADDING = IS_IOS ? 16 : 18;

const styles = StyleSheet.create({
  strip: { marginHorizontal: -PADDING, flexGrow: 0 },
  days: { gap: 6, paddingHorizontal: PADDING },
  day: {
    alignItems: "center",
    justifyContent: "center",
    gap: 1,
    width: 48,
    height: 52,
    borderRadius: metrics.controlRadius,
    borderCurve: "continuous",
  },
  number: { fontVariant: ["tabular-nums"] },
  selected: { color: "#ffffff" },
});
