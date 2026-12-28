import { StyleSheet, View } from "react-native";
import {
  Badge,
  ChipGroup,
  formatTimeAgo,
  ListRow,
  Switch,
  useAction,
  useCanControl,
  useTheme,
} from "../../../client/sdk";
import type { LightCommand, LightStatus } from "../types.js";
import { controlLight, PLUGIN_ID } from "./api";
import { Slider, type TrackStop } from "./Slider";

const RAINBOW: TrackStop[] = [
  { offset: 0, color: "#ff0000" },
  { offset: 0.17, color: "#ffff00" },
  { offset: 0.33, color: "#00ff00" },
  { offset: 0.5, color: "#00ffff" },
  { offset: 0.67, color: "#0000ff" },
  { offset: 0.83, color: "#ff00ff" },
  { offset: 1, color: "#ff0000" },
];
const WARM_TO_COOL: TrackStop[] = [
  { offset: 0, color: "#ffb46b" },
  { offset: 0.45, color: "#fff1e0" },
  { offset: 1, color: "#cfe0ff" },
];
const BRIGHTNESS_PRESETS = [25, 50, 75, 100].map((value) => ({ value, label: `${value}%` }));
const LABEL_WIDTH = 68;

const formatPercent = (value: number | null) => (value === null ? "—" : `${value}%`);
const formatKelvin = (value: number | null) => (value === null ? "—" : `${value} K`);
const formatHue = (value: number | null) => (value === null ? "—" : `${value}°`);

function HueSwatch({ hue }: { hue: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.swatch,
        { backgroundColor: `hsl(${hue}, 100%, 50%)`, borderColor: colors.border },
      ]}
    />
  );
}

interface LightPanelProps {
  light: LightStatus;
  onChange(light: LightStatus): void;
}

export function LightPanel({ light, onChange }: LightPanelProps) {
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const { name, online, on, brightness, hasColor, hue, kelvin, kelvinRange, updatedAt } = light;
  const disabled = busy || !canControl;

  const send = (command: LightCommand) =>
    run(async () => onChange(await controlLight(light.id, command)), `Could not control ${name}`);

  const details = [
    on ? "On" : "Off",
    updatedAt && `checked ${formatTimeAgo(updatedAt)}`,
    !canControl && "View only",
  ];

  return (
    <View style={styles.panel}>
      <ListRow
        title={name}
        detail={details.filter(Boolean).join(" · ")}
        trailing={
          online ? (
            <Switch
              label={`${name} power`}
              hideLabel
              checked={on}
              disabled={disabled}
              onChange={(next) => void send({ action: next ? "on" : "off" })}
            />
          ) : (
            <Badge tone="muted">Not answering</Badge>
          )
        }
      />
      {(brightness !== null || hasColor || kelvinRange) && (
        <View style={[styles.controls, !on && styles.off]}>
          {brightness !== null && (
            <Slider
              label="Brightness"
              labelWidth={LABEL_WIDTH}
              min={1}
              max={100}
              value={brightness}
              disabled={disabled}
              format={formatPercent}
              onCommit={(value) => send({ action: "brightness", brightness: value })}
            />
          )}
          {brightness !== null && online && (
            <ChipGroup
              label={`${name} brightness presets`}
              options={BRIGHTNESS_PRESETS}
              value={on ? brightness : 0}
              disabled={disabled}
              onChange={(value) => void send({ action: "brightness", brightness: value })}
            />
          )}
          {hasColor && (
            <Slider
              label="Color"
              labelWidth={LABEL_WIDTH}
              min={0}
              max={359}
              value={hue}
              disabled={disabled}
              track={RAINBOW}
              format={formatHue}
              renderValue={(value) => (value === null ? null : <HueSwatch hue={value} />)}
              onCommit={(value) => send({ action: "color", hue: value })}
            />
          )}
          {kelvinRange && (
            <Slider
              label="White"
              labelWidth={LABEL_WIDTH}
              {...kelvinRange}
              step={50}
              value={kelvin}
              disabled={disabled}
              track={WARM_TO_COOL}
              format={formatKelvin}
              onCommit={(value) => send({ action: "white", kelvin: value })}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 8 },
  controls: { gap: 6 },
  off: { opacity: 0.55 },
  swatch: { width: 20, height: 20, borderRadius: 10, borderWidth: 1 },
});
