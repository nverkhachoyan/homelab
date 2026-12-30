import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon, metrics, Text, useTheme } from "../../../client/sdk";
import { type Day, dayLabel, longDayLabel } from "./history";
import { RoundButton } from "./RoundButton";

interface DayBarProps {
  day: Day;
  /** Null when there is no video on that side. */
  onOlder: (() => void) | null;
  onNewer: (() => void) | null;
  onChoose(): void;
}

/** Goes from day to day, and opens the calendar for everything further away. */
export function DayBar({ day, onOlder, onNewer, onChoose }: DayBarProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.bar}>
      <RoundButton
        icon={ChevronLeft}
        label="Earlier day"
        disabled={!onOlder}
        onPress={() => onOlder?.()}
      />
      <Pressable
        role="button"
        aria-label={`${longDayLabel(day)}. Choose another day or time`}
        onPress={onChoose}
        style={({ pressed }) => [
          styles.day,
          { backgroundColor: colors.surface2, opacity: pressed ? 0.6 : 1 },
        ]}
      >
        <Icon icon={Calendar} size={16} color={colors.accent} />
        <Text
          size={14}
          weight="600"
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          style={styles.label}
        >
          {dayLabel(day)}
        </Text>
        <Icon icon={ChevronDown} size={13} color={colors.muted} />
      </Pressable>
      <RoundButton
        icon={ChevronRight}
        label="Later day"
        disabled={!onNewer}
        onPress={() => onNewer?.()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 8 },
  day: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: metrics.touchTarget,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  label: { flexShrink: 1 },
});
