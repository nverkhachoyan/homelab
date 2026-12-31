import { Thermometer } from "lucide-react-native";
import { Card, CardSkeleton, type PluginUi, SheetRow, usePolling } from "../../client/sdk";
import type { ThermostatStatus } from "./types.js";
import { getStatus, PLUGIN_ID, REFRESH_MS } from "./ui/api";
import { HistoryList } from "./ui/HistoryList";
import { HomeThermostat } from "./ui/HomeThermostat";
import { ThermostatPanel } from "./ui/ThermostatPanel";

function findTone(thermostat: ThermostatStatus | null): "warn" | "accent" | undefined {
  if (!thermostat?.online) return undefined;
  if (thermostat.action === "heating") return "warn";
  return thermostat.action === "cooling" ? "accent" : undefined;
}

function ThermostatCard() {
  const polled = usePolling(getStatus, REFRESH_MS, { topic: PLUGIN_ID });
  const { data, error } = polled;
  return (
    <Card icon={Thermometer} title="Thermostat" tone={findTone(data)} error={error ?? data?.error}>
      {data ? (
        <>
          <ThermostatPanel polled={polled} status={data} />
          <SheetRow title="History">
            <HistoryList />
          </SheetRow>
        </>
      ) : (
        !error && <CardSkeleton rows={2} />
      )}
    </Card>
  );
}

export default {
  label: "Thermostat",
  icon: Thermometer,
  section: "devices",
  cards: [ThermostatCard],
  home: { climate: HomeThermostat },
  homeSays: () => true,
} satisfies PluginUi;
