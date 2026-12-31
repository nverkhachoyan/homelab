import { Clock, Plus, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  Button,
  SegmentedControl,
  type SegmentedOption,
  Select,
  Subsection,
  Switch,
  Text,
  TextField,
  useTheme,
} from "../../../client/sdk";
import type { DiffuserGrade, DiffuserSchedule, DiffuserStatus } from "../types.js";
import { formatGradeOption, parseClockInput } from "./describe";
import type { DiffuserControl } from "./useDiffuser";

const MAX_SCHEDULES = 5;
const GRADE_NUMBERS = Array.from({ length: 20 }, (_, i) => i + 1);
const DAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;
const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const DEVICE_MODES: readonly SegmentedOption<"24h" | "schedule">[] = [
  { value: "24h", label: "24-hour" },
  { value: "schedule", label: "Schedules" },
];

interface ScheduleDraft {
  id: number;
  enabled: boolean;
  days: number[];
  start: string;
  end: string;
  grade: number;
}

function toDrafts(schedules: readonly DiffuserSchedule[]): ScheduleDraft[] {
  return schedules.map((slot, index) => ({
    id: index,
    enabled: slot.enabled,
    days: [...slot.days].sort((a, b) => a - b),
    start: slot.start,
    end: slot.end,
    grade: slot.grade,
  }));
}

function parseDrafts(
  drafts: readonly ScheduleDraft[],
): { schedules: DiffuserSchedule[]; error?: undefined } | { schedules: null; error: string } {
  const schedules: DiffuserSchedule[] = [];
  for (const draft of drafts) {
    const start = parseClockInput(draft.start);
    const end = parseClockInput(draft.end);
    if (!start || !end) {
      return { schedules: null, error: "Use 24-hour times like 08:30 and 22:00." };
    }
    if (draft.enabled && draft.days.length === 0) {
      return { schedules: null, error: "Pick at least one day for each enabled schedule." };
    }
    schedules.push({
      enabled: draft.enabled,
      days: [...draft.days].sort((a, b) => a - b),
      start,
      end,
      grade: draft.grade,
    });
  }
  return { schedules };
}

interface DayPickerProps {
  days: readonly number[];
  disabled: boolean;
  onToggle(day: number): void;
}

function DayPicker({ days, disabled, onToggle }: DayPickerProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.days}>
      {DAY_LABELS.map((label, day) => {
        const selected = days.includes(day);
        return (
          <Pressable
            key={DAY_NAMES[day]}
            role="checkbox"
            aria-label={DAY_NAMES[day]}
            aria-checked={selected}
            disabled={disabled}
            onPress={() => onToggle(day)}
            style={[
              styles.dayChip,
              {
                backgroundColor: selected ? colors.accentSoft : "transparent",
                borderColor: selected ? colors.accent : colors.border,
                opacity: disabled ? 0.5 : 1,
              },
            ]}
          >
            <Text size={12} weight="600" color={selected ? "accent" : "muted"}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

interface ScheduleEditorProps {
  diffuser: DiffuserStatus;
  grades: readonly DiffuserGrade[];
  activeMode: "24h" | "schedule";
  disabled: boolean;
  busy: boolean;
  onSave(schedules: DiffuserSchedule[], onSaved: () => void): void;
}

function ScheduleEditor({
  diffuser,
  grades,
  activeMode,
  disabled,
  busy,
  onSave,
}: ScheduleEditorProps) {
  const { colors } = useTheme();
  const [drafts, setDrafts] = useState<ScheduleDraft[] | null>(null);
  const [nextId, setNextId] = useState(100);
  const rows = drafts ?? toDrafts(diffuser.schedules);
  const parsed = drafts ? parseDrafts(drafts) : null;

  const gradeOptions = GRADE_NUMBERS.map((grade) => ({
    value: grade,
    label: formatGradeOption(grade, grades),
  }));

  const updateRow = (id: number, patch: Partial<ScheduleDraft>) => {
    setDrafts(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const toggleDay = (row: ScheduleDraft, day: number) => {
    const days = row.days.includes(day)
      ? row.days.filter((item) => item !== day)
      : [...row.days, day].sort((a, b) => a - b);
    updateRow(row.id, { days });
  };

  const addSchedule = () => {
    const id = nextId;
    setNextId(id + 1);
    setDrafts([
      ...rows,
      {
        id,
        enabled: true,
        days: [0, 1, 2, 3, 4, 5, 6],
        start: "08:00",
        end: "22:00",
        grade: diffuser.grade ?? 20,
      },
    ]);
  };

  return (
    <Subsection label="Onboard schedules">
      {activeMode === "24h" && (
        <Text color="muted" size={12}>
          Only used when Diffuser mode is set to Schedules.
        </Text>
      )}
      {rows.length === 0 ? (
        <Text color="muted" size={12.5}>
          No schedules saved on the diffuser.
        </Text>
      ) : (
        rows.map((row) => (
          <View key={row.id} style={[styles.slot, { borderColor: colors.border }]}>
            <View style={styles.slotTop}>
              <View style={styles.slotSwitch}>
                <Switch
                  label="Enabled"
                  checked={row.enabled}
                  disabled={disabled}
                  onChange={(enabled) => updateRow(row.id, { enabled })}
                />
              </View>
              <Button
                variant="ghost"
                icon={X}
                label="Remove schedule"
                disabled={disabled}
                onPress={() => setDrafts(rows.filter((item) => item.id !== row.id))}
              />
            </View>
            <View style={styles.timeRow}>
              <TextField
                label="Start time"
                placeholder="08:00"
                value={row.start}
                disabled={disabled}
                invalid={parseClockInput(row.start) === null}
                inputMode="numeric"
                maxLength={5}
                onChangeText={(text) => updateRow(row.id, { start: text.replace(/[^\d:]/g, "") })}
                style={styles.timeInput}
              />
              <Text color="muted" size={13}>
                to
              </Text>
              <TextField
                label="End time"
                placeholder="22:00"
                value={row.end}
                disabled={disabled}
                invalid={parseClockInput(row.end) === null}
                inputMode="numeric"
                maxLength={5}
                onChangeText={(text) => updateRow(row.id, { end: text.replace(/[^\d:]/g, "") })}
                style={styles.timeInput}
              />
            </View>
            <DayPicker
              days={row.days}
              disabled={disabled}
              onToggle={(day) => toggleDay(row, day)}
            />
            <Select
              label="Strength"
              options={gradeOptions}
              value={row.grade}
              disabled={disabled}
              onChange={(grade) => updateRow(row.id, { grade })}
            />
          </View>
        ))
      )}
      {parsed?.error && (
        <Text role="alert" color="err" size={12.5}>
          {parsed.error}
        </Text>
      )}
      <View style={styles.actions}>
        <Button
          icon={Plus}
          size="sm"
          disabled={disabled || rows.length >= MAX_SCHEDULES}
          onPress={addSchedule}
        >
          Add schedule
        </Button>
        {parsed && (
          <>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              disabled={disabled || parsed.schedules === null}
              onPress={() => {
                if (!parsed.schedules) return;
                onSave(parsed.schedules, () => setDrafts(null));
              }}
            >
              Save schedules
            </Button>
            <Button size="sm" disabled={disabled} onPress={() => setDrafts(null)}>
              Cancel
            </Button>
          </>
        )}
      </View>
    </Subsection>
  );
}

interface DeviceSettingsPanelProps {
  control: DiffuserControl;
  diffuser: DiffuserStatus;
}

export function DeviceSettingsPanel({ control, diffuser }: DeviceSettingsPanelProps) {
  const { busy, failure, canControl, isConnected, isReachable } = control;
  const disabled = busy || !canControl || !isConnected || !isReachable;
  const activeMode: "24h" | "schedule" = diffuser.deviceMode === "schedule" ? "schedule" : "24h";
  const isRecommended =
    diffuser.deviceMode === "24h" && diffuser.grade === 20 && diffuser.fan === true;

  const gradeOptions = GRADE_NUMBERS.map((grade) => ({
    value: grade,
    label: formatGradeOption(grade, diffuser.grades),
  }));

  return (
    <>
      {!isRecommended && canControl && (
        <Button
          variant="primary"
          loading={busy}
          disabled={disabled}
          onPress={() =>
            control.configure({
              deviceMode: "24h",
              grade: 20,
              fan: true,
              syncClock: true,
            })
          }
        >
          Set for Hub Auto (24-hour, Grade 20, Fan on)
        </Button>
      )}
      <SegmentedControl
        label="Diffuser mode"
        options={DEVICE_MODES}
        value={activeMode}
        disabled={disabled}
        onChange={(deviceMode) => control.configure({ deviceMode })}
      />
      <Select
        label={activeMode === "24h" ? "24-hour strength" : "Default strength"}
        options={gradeOptions}
        value={diffuser.grade ?? 20}
        disabled={disabled}
        onChange={(grade) => control.configure({ grade })}
      />
      <ScheduleEditor
        diffuser={diffuser}
        grades={diffuser.grades}
        activeMode={activeMode}
        disabled={disabled}
        busy={busy}
        onSave={(schedules, onSaved) => control.configure({ schedules }, onSaved)}
      />
      <Subsection label="Hardware">
        <Switch
          label="Internal fan"
          checked={diffuser.fan === true}
          disabled={disabled}
          onChange={(fan) => control.configure({ fan })}
        />
        <Switch
          label="Child lock"
          checked={diffuser.childLock === true}
          disabled={disabled}
          onChange={(childLock) => control.configure({ childLock })}
        />
        {canControl && (
          <Button
            icon={Clock}
            size="sm"
            loading={busy}
            disabled={disabled}
            onPress={() => control.configure({ syncClock: true })}
          >
            Sync device clock
          </Button>
        )}
        {(diffuser.firmwareVersion || diffuser.pcbaVersion) && (
          <Text color="muted" size={12}>
            {[
              diffuser.firmwareVersion && `Firmware ${diffuser.firmwareVersion}`,
              diffuser.pcbaVersion && `PCBA ${diffuser.pcbaVersion}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        )}
      </Subsection>
      {failure && (
        <Text color="err" size={12.5}>
          {failure}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  slot: {
    gap: 10,
    padding: 10,
    borderWidth: 1,
    borderRadius: 10,
  },
  slotTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  slotSwitch: { flex: 1 },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  timeInput: { width: 84, textAlign: "center" },
  days: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  dayChip: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
});
