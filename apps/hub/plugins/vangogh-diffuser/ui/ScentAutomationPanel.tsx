import { StyleSheet, View } from "react-native";
import {
  ChipGroup,
  formatTimeAgo,
  type Polled,
  Subsection,
  Switch,
  Text,
  useAction,
  useCanControl,
  useHub,
} from "../../../client/sdk";
import type { DiffuserOverview, ScentAutomationConfig } from "../types.js";
import { PLUGIN_ID, updateAutomation } from "./api";

const BURST_SECONDS = [30, 60, 120, 180, 300, 600, 900];
const COOLDOWN_MINUTES = [15, 30, 45, 60, 90, 120, 240];

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts = [
    hours && `${hours}h`,
    minutes && `${minutes}m`,
    seconds % 60 && `${seconds % 60}s`,
  ];
  return parts.filter(Boolean).join(" ");
}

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
    <View style={styles.field}>
      <Text color="muted" size={12}>
        {label}
      </Text>
      <ChipGroup
        label={label}
        options={values.map((choice) => ({
          value: choice,
          label: formatDuration(choice * unitSeconds),
        }))}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    </View>
  );
}

interface ScentAutomationPanelProps {
  polled: Polled<DiffuserOverview>;
  automation: ScentAutomationConfig;
}

export function ScentAutomationPanel({ polled, automation }: ScentAutomationPanelProps) {
  const { quietHours } = useHub();
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const disabled = busy || !canControl;

  const update = (patch: Partial<ScentAutomationConfig>) =>
    void run(async () => {
      const saved = await updateAutomation(patch);
      polled.setData((prev) => prev && { ...prev, automation: saved });
      return "Scent settings saved";
    }, "Failed saving scent settings");

  return (
    <Subsection label="Automation">
      <Switch
        label="Burst when heating or cooling starts"
        checked={automation.enabled}
        disabled={disabled}
        onChange={(enabled) => update({ enabled })}
      />
      <Switch
        label={`Skip during quiet hours (${quietHours.range || "off"})`}
        checked={automation.respectQuietHours}
        disabled={disabled}
        onChange={(respectQuietHours) => update({ respectQuietHours })}
      />
      <DurationField
        label="Burst length"
        choices={BURST_SECONDS}
        value={automation.burstSeconds}
        unitSeconds={1}
        disabled={disabled}
        onChange={(burstSeconds) => update({ burstSeconds })}
      />
      <DurationField
        label="Cooldown"
        choices={COOLDOWN_MINUTES}
        value={automation.cooldownMinutes}
        unitSeconds={60}
        disabled={disabled}
        onChange={(cooldownMinutes) => update({ cooldownMinutes })}
      />
      {automation.lastTriggeredAt && (
        <Text color="muted" size={12.5}>
          {["Last auto-burst", automation.lastTriggerReason].filter(Boolean).join(": ")} ·{" "}
          {formatTimeAgo(automation.lastTriggeredAt)}
        </Text>
      )}
    </Subsection>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
});
