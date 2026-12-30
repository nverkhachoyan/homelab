import { Flame, Snowflake, Thermometer } from "lucide-react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  Icon,
  type PluginUi,
  usePolling,
  useTheme,
} from "../../client/sdk";
import type { ThermostatStatus } from "./types.js";
import { getStatus, REFRESH_MS } from "./ui/api";
import { HistoryList } from "./ui/HistoryList";
import { HomeThermostat } from "./ui/HomeThermostat";
import { ThermostatPanel } from "./ui/ThermostatPanel";

const TOPIC = { topic: "homekit-thermostat" };

function HvacBadge({ thermostat }: { thermostat: ThermostatStatus }) {
  const { colors } = useTheme();
  if (!thermostat.online) return <Badge tone="muted">Offline</Badge>;
  if (thermostat.action === "heating") {
    return (
      <Badge tone="warn">
        <Icon icon={Flame} size={11} color={colors.warn} />
        Heating
      </Badge>
    );
  }
  if (thermostat.action === "cooling") {
    return (
      <Badge tone="accent">
        <Icon icon={Snowflake} size={11} color={colors.accent} />
        Cooling
      </Badge>
    );
  }
  return <Badge tone="muted">Idle</Badge>;
}

function findTone(thermostat: ThermostatStatus | null): "warn" | "accent" | undefined {
  if (!thermostat?.online) return undefined;
  if (thermostat.action === "heating") return "warn";
  return thermostat.action === "cooling" ? "accent" : undefined;
}

function ThermostatCard() {
  const { data, error, setData } = usePolling(getStatus, REFRESH_MS, TOPIC);
  return (
    <Card
      icon={Thermometer}
      title="Climate"
      tone={findTone(data)}
      error={error ?? data?.error}
      action={data && <HvacBadge thermostat={data} />}
    >
      {data ? (
        <>
          <ThermostatPanel status={data} setData={setData} />
          <HistoryList />
        </>
      ) : (
        !error && <CardSkeleton rows={2} />
      )}
    </Card>
  );
}

export default {
  icon: Thermometer,
  section: "devices",
  cards: [ThermostatCard],
  home: { climate: HomeThermostat },
  homeSays: () => true,
} satisfies PluginUi;
