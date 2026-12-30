import { Lightbulb } from "lucide-react-native";
import {
  formatWhen,
  HomeCard,
  type Polled,
  Switch,
  useCanControl,
  useChange,
  useIsConnected,
} from "../../../client/sdk";
import type { LightStatus, MatterOverview } from "../types.js";
import { controlLight, PLUGIN_ID } from "./api";
import { useMatter } from "./useMatter";

interface HomeLightProps {
  polled: Polled<MatterOverview>;
  light: LightStatus;
  onChange(light: LightStatus): void;
}

function HomeLight({ polled, light, onChange }: HomeLightProps) {
  const { busy, failure, run } = useChange();
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { id, name, online, on, brightness, updatedAt } = light;
  const card = { polled, icon: Lightbulb, title: name, section: "devices" } as const;

  if (!online) {
    return (
      <HomeCard
        {...card}
        value="Offline"
        detail={updatedAt && `Last seen ${formatWhen(updatedAt)}`}
      />
    );
  }
  const toggle = (next: boolean) =>
    run(
      async () => onChange(await controlLight(id, { action: next ? "on" : "off" })),
      `It didn't turn ${next ? "on" : "off"}`,
    );
  return (
    <HomeCard
      {...card}
      value={!on ? "Off" : brightness === null ? "On" : `${brightness}%`}
      detail={failure}
      detailColor="err"
      trailing={
        canControl && (
          <Switch
            label={name}
            hideLabel
            checked={on}
            disabled={busy || !isConnected}
            onChange={toggle}
          />
        )
      }
    />
  );
}

export function HomeLights() {
  const { polled, data, updateLight } = useMatter();
  if (!data) {
    return (
      <HomeCard polled={polled} icon={Lightbulb} title="Lights" section="devices" value={null} />
    );
  }
  return data.lights.map((light) => (
    <HomeLight key={light.id} polled={polled} light={light} onChange={updateLight} />
  ));
}
