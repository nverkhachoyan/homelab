import { Badge, formatTimeAgo, Switch, useAction } from "../../web/sdk";
import { controlLight } from "./api";
import { Slider } from "./Slider";
import type { LightCommand, LightStatus } from "./types.js";

const RAINBOW =
  "linear-gradient(to right, #f00, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00)";
const WARM_TO_COOL = "linear-gradient(to right, #ffb46b, #fff1e0 45%, #cfe0ff)";
const BRIGHTNESS_PRESETS = [25, 50, 75, 100] as const;

const formatPercent = (value: number | null) => (value === null ? "—" : `${value}%`);
const formatKelvin = (value: number | null) => (value === null ? "—" : `${value} K`);
const formatHue = (hue: number | null) =>
  hue === null ? "—" : <i className="light-hue" style={{ background: `hsl(${hue} 100% 50%)` }} />;

interface LightPanelProps {
  light: LightStatus;
  onChange(light: LightStatus): void;
}

export function LightPanel({ light, onChange }: LightPanelProps) {
  const { busy, run } = useAction();
  const { name, online, on, brightness, hasColor, hue, kelvin, kelvinRange, updatedAt } = light;

  const send = (command: LightCommand) =>
    run(async () => onChange(await controlLight(light.id, command)), `Could not control ${name}`);

  return (
    <div className={`matter-block light ${on ? "" : "light-off"}`}>
      <div className="split-row">
        <div>
          <div className="control-name">{name}</div>
          <div className="control-sub">
            {[on ? "On" : "Off", updatedAt && `checked ${formatTimeAgo(updatedAt)}`]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        {online ? (
          <Switch
            label={`${name} power`}
            hideLabel
            checked={on}
            disabled={busy}
            onChange={(next) => void send({ action: next ? "on" : "off" })}
          />
        ) : (
          <Badge tone="muted">Not answering</Badge>
        )}
      </div>

      {(brightness !== null || hasColor || kelvinRange) && (
        <div className="matter-controls">
          {brightness !== null && (
            <>
              <Slider
                label="Brightness"
                min={1}
                max={100}
                value={brightness}
                disabled={busy}
                format={formatPercent}
                onCommit={(value) => send({ action: "brightness", brightness: value })}
              />
              {online && (
                <div className="chip-row">
                  {BRIGHTNESS_PRESETS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={`chip ${on && brightness === level ? "active" : ""}`}
                      disabled={busy}
                      onClick={() => void send({ action: "brightness", brightness: level })}
                    >
                      {level}%
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {hasColor && (
            <Slider
              label="Color"
              min={0}
              max={359}
              value={hue}
              disabled={busy}
              track={RAINBOW}
              format={formatHue}
              onCommit={(value) => send({ action: "color", hue: value })}
            />
          )}
          {kelvinRange && (
            <Slider
              label="White"
              {...kelvinRange}
              value={kelvin}
              disabled={busy}
              track={WARM_TO_COOL}
              format={formatKelvin}
              onCommit={(value) => send({ action: "white", kelvin: value })}
            />
          )}
        </div>
      )}
    </div>
  );
}
