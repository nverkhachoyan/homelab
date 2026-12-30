import { type Polled, Select, Switch, Text, useCanControl, useChange } from "../../../client/sdk";
import type { DiffuserOverview, ScentAutomationConfig } from "../types.js";
import { PLUGIN_ID, updateAutomation } from "./api";
import { formatDuration } from "./describe";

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

  const update = (patch: Partial<ScentAutomationConfig>) =>
    run(async () => {
      const saved = await updateAutomation(patch);
      polled.setData((prev) => prev && { ...prev, automation: saved });
    }, "That didn't save. Try again.");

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
      {failure && (
        <Text color="err" size={12.5}>
          {failure}
        </Text>
      )}
    </>
  );
}
