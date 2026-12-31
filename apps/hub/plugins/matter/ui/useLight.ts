import { type Setpoint, useSetpoint, useWanted, type Wanted } from "../../../client/sdk";
import type { LightCommand, LightStatus } from "../types.js";
import { controlLight } from "./api";

export interface LightControl {
  isOn: boolean;
  /** 0 while the light is off, and null when it cannot be dimmed. */
  brightness: Setpoint;
  hue: Wanted<number>;
  kelvin: Wanted<number>;
  /** What did not work. */
  failure: string | null;
  toggle(on: boolean): void;
}

export function useLight(light: LightStatus, onChange: (light: LightStatus) => void): LightControl {
  const send = async (command: LightCommand) => onChange(await controlLight(light.id, command));
  const power = useWanted(light.on, (on) => send({ action: on ? "on" : "off" }));
  const brightness = useSetpoint({
    value: light.brightness !== null && !power.value ? 0 : light.brightness,
    min: 1,
    max: 100,
    step: 10,
    send: (value) => send({ action: "brightness", brightness: value }),
  });
  const hue = useWanted(light.hue, (value) => send({ action: "color", hue: value }));
  const kelvin = useWanted(light.kelvin, (value) => send({ action: "white", kelvin: value }));
  // Each of these also turns the light on.
  const settings = [brightness, hue, kelvin];

  return {
    isOn: power.value === true || settings.some(({ pending }) => pending),
    brightness,
    hue,
    kelvin,
    failure:
      power.failed !== null
        ? `It didn't turn ${power.failed ? "on" : "off"}`
        : settings.some(({ failed }) => failed !== null)
          ? "It didn't change"
          : null,
    toggle(on) {
      // Otherwise a step that is still waiting would turn the light back on.
      for (const setting of settings) setting.forget();
      power.want(on);
    },
  };
}
