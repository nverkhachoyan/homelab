import { StyleSheet, View } from "react-native";
import {
  Badge,
  ChipGroup,
  formatTimeAgo,
  ListRow,
  Switch,
  Text,
  useCanControl,
  useTheme,
} from "../../../client/sdk";
import type { LightStatus } from "../types.js";
import { PLUGIN_ID } from "./api";
import { describeBrightness } from "./describe";
import { LevelControl } from "./LevelControl";
import { Slider, type TrackStop } from "./Slider";
import { useLight } from "./useLight";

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
  const { isOn, brightness, hue, kelvin, failure, toggle } = useLight(light, onChange);
  const canControl = useCanControl(PLUGIN_ID);
  const { name, online, hasColor, kelvinRange, updatedAt } = light;
  const canDim = brightness.value !== null;
  const disabled = !canControl;

  const details = [
    isOn ? "On" : "Off",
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
              checked={isOn}
              disabled={disabled}
              onChange={toggle}
            />
          ) : (
            <Badge tone="muted">Not answering</Badge>
          )
        }
      />
      {failure && (
        <Text role="alert" color="err" size={12.5}>
          {failure}
        </Text>
      )}
      {(canDim || hasColor || kelvinRange) && (
        <View style={[styles.controls, !isOn && styles.off]}>
          {canDim && (
            <LevelControl
              label="Brightness"
              labelWidth={LABEL_WIDTH}
              lessLabel={`Dim ${name}`}
              moreLabel={`Brighten ${name}`}
              setpoint={brightness}
              disabled={disabled}
              format={describeBrightness}
            />
          )}
          {canDim && online && (
            <ChipGroup
              label={`${name} brightness presets`}
              options={BRIGHTNESS_PRESETS}
              value={brightness.value ?? 0}
              disabled={disabled}
              onChange={(value) => brightness.want(value)}
            />
          )}
          {hasColor && (
            <Slider
              label="Color"
              labelWidth={LABEL_WIDTH}
              min={0}
              max={359}
              value={hue.value}
              disabled={disabled}
              track={RAINBOW}
              format={formatHue}
              renderValue={(value) => (value === null ? null : <HueSwatch hue={value} />)}
              onCommit={hue.want}
            />
          )}
          {kelvinRange && (
            <Slider
              label="White"
              labelWidth={LABEL_WIDTH}
              {...kelvinRange}
              step={50}
              value={kelvin.value}
              disabled={disabled}
              track={WARM_TO_COOL}
              format={formatKelvin}
              onCommit={kelvin.want}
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
