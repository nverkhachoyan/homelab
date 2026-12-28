import { BatteryCharging } from "lucide-react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  formatTimeAgo,
  formatUptime,
  type PluginUi,
  pluginApi,
  Stat,
  StatRow,
  Text,
  Tile,
  usePolling,
} from "../../client/sdk";
import type { UpsStatus } from "./types.js";

function describeState(ups: UpsStatus): { label: string; tone: "ok" | "warn" | "err" } {
  if (!ups.online) return { label: "Offline", tone: "err" };
  if (ups.lowBattery) return { label: "Low battery", tone: "err" };
  if (ups.onBattery) return { label: "On battery", tone: "warn" };
  return { label: "Online", tone: "ok" };
}

const formatPercent = (value: number | null) => (value === null ? "—" : `${value}%`);

const formatRuntime = (seconds: number | null) => (seconds === null ? "—" : formatUptime(seconds));

const REFRESH_MS = 60_000;

const api = pluginApi("nut-ups");
const getStatus = () => api.get<UpsStatus>("status");

const useUps = () => usePolling(getStatus, REFRESH_MS, { topic: "nut-ups" });

function UpsCard() {
  const { data, error } = useUps();
  const state = data && describeState(data);

  return (
    <Card
      icon={BatteryCharging}
      title={data?.name ?? "UPS"}
      error={error ?? data?.error}
      action={state && <Badge tone={state.tone}>{state.label}</Badge>}
    >
      {data?.updatedAt ? (
        <>
          <StatRow>
            <Stat label="Battery" value={formatPercent(data.batteryPercent)} tone="accent" />
            <Stat label="Load" value={formatPercent(data.loadPercent)} />
            <Stat label="Est. runtime" value={formatRuntime(data.runtimeSeconds)} />
          </StatRow>
          <Text color="muted" size={12.5}>
            {[
              data.model,
              data.inputVoltage !== null && `${data.inputVoltage} V input`,
              data.replaceBattery && "Replace battery",
              `Updated ${formatTimeAgo(data.updatedAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </>
      ) : (
        !error && !data?.error && <CardSkeleton stats rows={1} />
      )}
    </Card>
  );
}

function UpsTile() {
  const { data } = useUps();
  const state = data && describeState(data);
  const hasCharge = data?.online && data.batteryPercent !== null;

  return (
    <Tile
      icon={BatteryCharging}
      label={data?.name ?? "UPS"}
      value={state?.label ?? "—"}
      detail={
        hasCharge &&
        `${data.batteryPercent}% battery · ${formatRuntime(data.runtimeSeconds)} runtime`
      }
      tone={state && state.tone !== "ok" ? state.tone : undefined}
    />
  );
}

export default {
  icon: BatteryCharging,
  section: "system",
  cards: [UpsCard],
  tiles: [UpsTile],
} satisfies PluginUi;
