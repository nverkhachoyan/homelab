import { Lightbulb } from "lucide-react-native";
import {
  formatWhen,
  HomeCard,
  type Polled,
  Stepper,
  Switch,
  useCanControl,
  useIsConnected,
} from "../../../client/sdk";
import type { LightStatus, MatterOverview } from "../types.js";
import { PLUGIN_ID } from "./api";
import { describeBrightness } from "./describe";
import { useLight } from "./useLight";
import { useMatter } from "./useMatter";

interface HomeLightProps {
  polled: Polled<MatterOverview>;
  light: LightStatus;
  onChange(light: LightStatus): void;
}

function HomeLight({ polled, light, onChange }: HomeLightProps) {
  const { isOn, brightness, failure, toggle } = useLight(light, onChange);
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { name, online, updatedAt } = light;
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
  const canDim = canControl && brightness.value !== null;
  return (
    <HomeCard
      {...card}
      value={!isOn ? "Off" : canDim ? "On" : describeBrightness(brightness.value)}
      detail={failure}
      detailColor="err"
      trailing={
        canControl && (
          <Switch label={name} hideLabel checked={isOn} disabled={!isConnected} onChange={toggle} />
        )
      }
    >
      {canDim && (
        <Stepper
          compact
          setpoint={brightness}
          lessLabel={`Dim ${name}`}
          moreLabel={`Brighten ${name}`}
          disabled={!isConnected}
          format={describeBrightness}
        />
      )}
    </HomeCard>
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
