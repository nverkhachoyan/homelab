import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button,
  type Polled,
  Select,
  Switch,
  Text,
  TextField,
  useCanControl,
  useChange,
} from "../../../client/sdk";
import type { DiffuserOverview, ScentAutomationConfig } from "../types.js";
import { PLUGIN_ID, updateAutomation } from "./api";
import { formatDuration, parseClockInput } from "./describe";

const SPRAY_SECONDS = [30, 60, 120, 180, 300, 600, 900];
const WAIT_MINUTES = [15, 30, 45, 60, 90, 120, 240];

interface DurationFieldProps {
  label: string;
  choices: number[];
  value: number;
  unitSeconds: number;
  disabled: boolean;
  onChange(value: number): void;
}

function DurationField({
  label,
  choices,
  value,
  unitSeconds,
  disabled,
  onChange,
}: DurationFieldProps) {
  const values = [...new Set([...choices, value])].sort((a, b) => a - b);
  return (
    <Select
      label={label}
      options={values.map((choice) => ({
        value: choice,
        label: formatDuration(choice * unitSeconds),
      }))}
      value={value}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

interface ScentAutomationPanelProps {
  polled: Polled<DiffuserOverview>;
  automation: ScentAutomationConfig;
}

export function ScentAutomationPanel({ polled, automation }: ScentAutomationPanelProps) {
  const { busy, failure, run } = useChange();
  const canControl = useCanControl(PLUGIN_ID);
  const disabled = busy || !canControl;
  const [startDraft, setStartDraft] = useState(automation.activeHoursStart);
  const [endDraft, setEndDraft] = useState(automation.activeHoursEnd);

  useEffect(() => {
    setStartDraft(automation.activeHoursStart);
    setEndDraft(automation.activeHoursEnd);
  }, [automation.activeHoursStart, automation.activeHoursEnd]);

  const update = (patch: Partial<ScentAutomationConfig>) =>
    run(async () => {
      const saved = await updateAutomation(patch);
      polled.setData((prev) => prev && { ...prev, automation: saved });
      await polled.refresh();
    }, "That didn't save. Try again.");

  const parsedStart = parseClockInput(startDraft);
  const parsedEnd = parseClockInput(endDraft);
  const hoursDirty =
    startDraft !== automation.activeHoursStart || endDraft !== automation.activeHoursEnd;
  const hoursValid = parsedStart !== null && parsedEnd !== null;

  return (
    <>
      <Switch
        label="Spray when heating or cooling starts"
        checked={automation.enabled}
        disabled={disabled}
        onChange={(enabled) => update({ enabled })}
      />
      <DurationField
        label="Spray for"
        choices={SPRAY_SECONDS}
        value={automation.burstSeconds}
        unitSeconds={1}
        disabled={disabled}
        onChange={(burstSeconds) => update({ burstSeconds })}
      />
      <DurationField
        label="Then wait at least"
        choices={WAIT_MINUTES}
        value={automation.cooldownMinutes}
        unitSeconds={60}
        disabled={disabled}
        onChange={(cooldownMinutes) => update({ cooldownMinutes })}
      />
      <Switch
        label="Stop if heating or cooling ends"
        checked={automation.stopWhenHvacStops}
        disabled={disabled}
        onChange={(stopWhenHvacStops) => update({ stopWhenHvacStops })}
      />
      <Switch
        label="Only spray during active hours"
        checked={automation.activeHoursEnabled}
        disabled={disabled}
        onChange={(activeHoursEnabled) => update({ activeHoursEnabled })}
      />
      {automation.activeHoursEnabled && (
        <View style={styles.hoursBlock}>
          <View style={styles.hoursRow}>
            <View style={styles.timeField}>
              <Text color="muted" size={12}>
                Start (24h)
              </Text>
              <TextField
                label="Active hours start"
                placeholder="07:00"
                value={startDraft}
                disabled={disabled}
                invalid={parsedStart === null}
                inputMode="numeric"
                maxLength={5}
                onChangeText={(text) => setStartDraft(text.replace(/[^\d:]/g, ""))}
              />
            </View>
            <View style={styles.timeField}>
              <Text color="muted" size={12}>
                End (24h)
              </Text>
              <TextField
                label="Active hours end"
                placeholder="22:30"
                value={endDraft}
                disabled={disabled}
                invalid={parsedEnd === null}
                inputMode="numeric"
                maxLength={5}
                onChangeText={(text) => setEndDraft(text.replace(/[^\d:]/g, ""))}
              />
            </View>
          </View>
          {hoursDirty && (
            <View style={styles.actions}>
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                disabled={disabled || !hoursValid}
                onPress={() => {
                  if (parsedStart && parsedEnd) {
                    void update({ activeHoursStart: parsedStart, activeHoursEnd: parsedEnd });
                  }
                }}
              >
                Save hours
              </Button>
              <Button
                size="sm"
                disabled={disabled}
                onPress={() => {
                  setStartDraft(automation.activeHoursStart);
                  setEndDraft(automation.activeHoursEnd);
                }}
              >
                Cancel
              </Button>
            </View>
          )}
          <Text color="muted" size={12}>
            Manual sprays still work anytime outside these hours.
          </Text>
        </View>
      )}
      {failure && (
        <Text color="err" size={12.5}>
          {failure}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  hoursBlock: { gap: 8 },
  hoursRow: { flexDirection: "row", gap: 10 },
  timeField: { flex: 1, gap: 4 },
  actions: { flexDirection: "row", gap: 8 },
});
