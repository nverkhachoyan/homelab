import { Blinds, Lightbulb } from "lucide-react-native";
import { Card, CardSkeleton, List, type PluginUi } from "../../client/sdk";
import { BlindsPanel } from "./ui/BlindsPanel";
import { HomeBlinds } from "./ui/HomeBlinds";
import { HomeLights } from "./ui/HomeLights";
import { LightPanel } from "./ui/LightPanel";
import { useMatter } from "./ui/useMatter";

function BlindsCard() {
  const { data, error, updateBlinds } = useMatter();
  if (data?.blinds.length === 0) return null;
  return (
    <Card icon={Blinds} title="Blinds" error={error ?? data?.blinds.find((b) => b.error)?.error}>
      {data ? (
        <List>
          {data.blinds.map((blinds) => (
            <BlindsPanel key={blinds.id} blinds={blinds} onChange={updateBlinds} />
          ))}
        </List>
      ) : (
        !error && <CardSkeleton rows={2} />
      )}
    </Card>
  );
}

function LightsCard() {
  const { data, error, updateLight } = useMatter();
  if (data?.lights.length === 0) return null;
  return (
    <Card
      icon={Lightbulb}
      title="Lights"
      error={error ?? data?.lights.find((light) => light.error)?.error}
    >
      {data ? (
        <List>
          {data.lights.map((light) => (
            <LightPanel key={light.id} light={light} onChange={updateLight} />
          ))}
        </List>
      ) : (
        !error && <CardSkeleton rows={2} />
      )}
    </Card>
  );
}

export default {
  label: "Lights & Blinds",
  icon: Blinds,
  section: "devices",
  cards: [LightsCard, BlindsCard],
  home: { lights: HomeLights, blinds: HomeBlinds },
  // A move that the schedule could not make is only said by its alert.
  homeSays: (alert) => /is unreachable\.$|the battery is at/.test(alert),
} satisfies PluginUi;
