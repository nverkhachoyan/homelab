import { Flame, Snowflake, Thermometer } from "lucide-react";
import { Badge, Card, CardSkeleton, type PluginUi, Tile, usePolling } from "../../web/sdk";
import { getStatus } from "./api";
import { HistoryList } from "./HistoryList";
import { ThermostatPanel } from "./ThermostatPanel";
import type { ThermostatStatus } from "./types.js";
import "./thermostat.css";

const TOPIC = { topic: "homekit-thermostat" };
const REFRESH_MS = 60_000;

function HvacBadge({ thermostat }: { thermostat: ThermostatStatus }) {
  if (!thermostat.online) {
    return <Badge tone="muted">Offline</Badge>;
  }
  if (thermostat.action === "heating") {
    return (
      <Badge tone="warn">
        <Flame size={11} /> Heating
      </Badge>
    );
  }
  if (thermostat.action === "cooling") {
    return (
      <Badge tone="accent">
        <Snowflake size={11} /> Cooling
      </Badge>
    );
  }
  return <Badge tone="muted">Idle</Badge>;
}

function ThermostatCard() {
  const { data, error, setData } = usePolling(getStatus, REFRESH_MS, TOPIC);
  const cardTone =
    data?.action === "heating" ? "warn" : data?.action === "cooling" ? "accent" : undefined;

  return (
    <Card
      icon={Thermometer}
      title="Climate"
      tone={cardTone}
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

function describeThermostat({ online, mode, targetTempF, action }: ThermostatStatus): string {
  if (!online) return "Offline";
  if (mode === "off") return "Turned off";
  const target = targetTempF === null ? "" : ` to ${targetTempF}°`;
  return `${mode === "auto" ? "Auto" : mode === "heat" ? "Heat" : "Cool"}${target} · ${action}`;
}

function ThermostatTile() {
  const { data } = usePolling(getStatus, REFRESH_MS, TOPIC);
  return (
    <Tile
      icon={Thermometer}
      label="Climate"
      value={data?.currentTempF == null ? "—" : `${data.currentTempF}°F`}
      detail={data && describeThermostat(data)}
      tone={data?.action === "heating" ? "warn" : data?.action === "cooling" ? "accent" : undefined}
    />
  );
}

export default {
  icon: Thermometer,
  section: "devices",
  cards: [ThermostatCard],
  tiles: [ThermostatTile],
} satisfies PluginUi;
