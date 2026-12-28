import { Plus, X } from "lucide-react-native";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button,
  formatWhen,
  Subsection,
  Switch,
  Text,
  TextField,
  useAction,
  useCanControl,
} from "../../../client/sdk";
import type { BlindsSchedule, ScheduledBlinds, ScheduledMove } from "../types.js";
import { PLUGIN_ID, updateSchedule } from "./api";
import { MAX_MOVES, type MoveDraft, parseMoves, parsePercent, parseTime } from "./schedule";

const toDrafts = (moves: ScheduledMove[]): MoveDraft[] =>
  moves.map(({ at, openPercent }, index) => ({
    id: index,
    at,
    openPercent: String(openPercent),
  }));

interface MoveRowProps {
  move: MoveDraft;
  disabled: boolean;
  onEdit(change: Partial<MoveDraft>): void;
  onRemove(): void;
}

function MoveRow({ move, disabled, onEdit, onRemove }: MoveRowProps) {
  const time = parseTime(move.at);
  return (
    <View style={styles.row}>
      <TextField
        label="Time"
        placeholder="HH:MM"
        value={move.at}
        disabled={disabled}
        invalid={time === null}
        inputMode="numeric"
        maxLength={5}
        selectTextOnFocus
        onChangeText={(at) => onEdit({ at: at.replace(/[^\d:]/g, "") })}
        onBlur={() => {
          if (time !== null && time !== move.at) onEdit({ at: time });
        }}
        style={styles.time}
      />
      <TextField
        label="Percent open"
        placeholder="0–100"
        value={move.openPercent}
        disabled={disabled}
        invalid={parsePercent(move.openPercent) === null}
        inputMode="numeric"
        maxLength={3}
        selectTextOnFocus
        onChangeText={(text) => onEdit({ openPercent: text.replace(/\D/g, "") })}
        style={styles.percent}
      />
      <Text color="muted" size={13} style={styles.unit}>
        % open
      </Text>
      <Button
        variant="ghost"
        icon={X}
        label={`Remove the ${move.at} move`}
        disabled={disabled}
        onPress={onRemove}
      />
    </View>
  );
}

interface SchedulePanelProps {
  blinds: ScheduledBlinds;
  onChange(blinds: ScheduledBlinds): void;
}

export function SchedulePanel({ blinds, onChange }: SchedulePanelProps) {
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const [draft, setDraft] = useState<MoveDraft[] | null>(null);
  const nextId = useRef(MAX_MOVES);
  const { schedule, nextMove } = blinds;
  const disabled = busy || !canControl;
  const rows = draft ?? toDrafts(schedule.moves);
  const parsed = draft && parseMoves(draft);

  const save = (next: BlindsSchedule, onSaved?: () => void) =>
    void run(async () => {
      onChange(await updateSchedule(blinds.id, next));
      onSaved?.();
      return "Schedule saved";
    }, "Failed saving the schedule");

  const addRow = () => {
    nextId.current += 1;
    setDraft([...rows, { id: nextId.current, at: "12:00", openPercent: "50" }]);
  };

  return (
    <Subsection>
      <Switch
        label="Move every day at set times"
        checked={schedule.enabled}
        disabled={disabled}
        onChange={(enabled) => save({ enabled, moves: schedule.moves })}
      />
      {rows.map((move) => (
        <MoveRow
          key={move.id}
          move={move}
          disabled={disabled}
          onEdit={(change) =>
            setDraft(rows.map((row) => (row.id === move.id ? { ...row, ...change } : row)))
          }
          onRemove={() => setDraft(rows.filter((row) => row.id !== move.id))}
        />
      ))}
      {parsed?.error && (
        <Text role="alert" color="err" size={12.5}>
          {parsed.error}
        </Text>
      )}
      {canControl && (
        <View style={styles.actions}>
          <Button icon={Plus} disabled={busy || rows.length >= MAX_MOVES} onPress={addRow}>
            Add time
          </Button>
          {parsed && (
            <>
              <Button
                variant="primary"
                loading={busy}
                disabled={parsed.moves === null}
                onPress={() => {
                  if (!parsed.moves) return;
                  save({ enabled: schedule.enabled, moves: parsed.moves }, () => setDraft(null));
                }}
              >
                Save
              </Button>
              <Button disabled={busy} onPress={() => setDraft(null)}>
                Cancel
              </Button>
            </>
          )}
        </View>
      )}
      {nextMove && !draft && (
        <Text color="muted" size={12.5}>
          Next: {nextMove.openPercent}% open, {formatWhen(nextMove.at)}
        </Text>
      )}
    </Subsection>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  time: { width: 84, textAlign: "center" },
  percent: { width: 72, textAlign: "center" },
  unit: { flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
