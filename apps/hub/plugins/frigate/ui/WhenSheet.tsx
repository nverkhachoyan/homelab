import { Clock, Play } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button, Text } from "../../../client/sdk";
import type { RecordedDay } from "../types.js";
import { Calendar } from "./Calendar";
import { clockLabel, dayFrom, dayKey, longDayLabel } from "./history";
import { MediaModal } from "./MediaModal";
import { describeRecorded } from "./month";
import type { Wish } from "./seek";
import { TimePicker } from "./TimePicker";

/** From here on, the calendar and the time fit next to each other. */
const TWO_COLUMNS = 700;

interface WhenSheetProps {
  /** The moment on screen, in seconds since 1970. */
  time: number;
  recorded: RecordedDay[] | null;
  cameraName: string;
  onChoose(wish: Wish): void;
  onClose(): void;
}

/** Chooses a day, and if it matters also the exact time. */
export function WhenSheet({ time, recorded, cameraName, onChoose, onClose }: WhenSheetProps) {
  const { width } = useWindowDimensions();
  const [key, setKey] = useState(() => dayKey(time * 1000));
  const [clock, setClock] = useState(() => {
    const date = new Date(time * 1000);
    return { hours: date.getHours(), minutes: date.getMinutes() };
  });
  const today = dayKey(Date.now());
  const day = dayFrom(key, Date.now());
  const found = recorded?.find((candidate) => candidate.day === key);
  const [year, month, date] = key.split("-").map(Number);
  const chosen = new Date(year, month - 1, date, clock.hours, clock.minutes).getTime();
  const choose = (wish: Wish) => {
    onChoose(wish);
    onClose();
  };
  const isRow = width >= TWO_COLUMNS;
  return (
    <MediaModal title="Choose a day" detail={cameraName} onClose={onClose}>
      <View style={isRow ? styles.row : styles.column}>
        <View style={isRow && styles.half}>
          <Calendar value={key} today={today} recorded={recorded} onChange={setKey} />
        </View>
        <View style={[styles.choices, isRow && styles.half]}>
          <View>
            <Text size={16} weight="600">
              {longDayLabel(day)}
            </Text>
            <Text size={13} color="muted">
              {recorded ? describeRecorded(key, found) : "Looking for video…"}
            </Text>
          </View>
          <Button
            variant="primary"
            icon={Play}
            disabled={recorded !== null && !found}
            onPress={() => choose({ kind: "day", key })}
          >
            Watch this day
          </Button>
          <Text size={13.5} weight="600" style={styles.or}>
            Or go to an exact time
          </Text>
          <TimePicker value={clock} onChange={setClock} />
          <Button
            icon={Clock}
            disabled={(recorded !== null && !found) || chosen > Date.now()}
            onPress={() => choose({ kind: "at", time: chosen / 1000 })}
          >
            {`Go to ${clockLabel(chosen)}`}
          </Button>
        </View>
      </View>
    </MediaModal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 28 },
  column: { gap: 20 },
  half: { flex: 1, minWidth: 0 },
  choices: { gap: 12 },
  or: { paddingTop: 8 },
});
