import { BatteryCharging } from "lucide-react";
import {
  Badge,
  Card,
  formatTimeAgo,
  formatUptime,
  type PluginUi,
  pluginApi,
  Tile,
  usePolling,
} from "../../web/sdk";
import type { UpsStatus } from "./types.js";

function describeState(ups: UpsStatus): { label: string; tone: "ok" | "warn" | "err" } {
  if (!ups.online) return { label: "Offline", tone: "err" };
  if (ups.lowBattery) return { label: "Low battery", tone: "err" };
  if (ups.onBattery) return { label: "On battery", tone: "warn" };
  return { label: "Online", tone: "ok" };
}

const formatPercent = (value: number | null) => (value === null ? "—" : `${value}%`);

const formatRuntime = (seconds: number | null) => (seconds === null ? "—" : formatUptime(seconds));

const getStatus = () => pluginApi("nut-ups").get<UpsStatus>("status");

const useUps = () => usePolling(getStatus, 60_000, { topic: "nut-ups" });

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
          <div className="stats-row">
            <div className="stat-box">
              <span className="stat-label">Battery</span>
              <strong className="stat-value accent">{formatPercent(data.batteryPercent)}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Load</span>
              <strong className="stat-value">{formatPercent(data.loadPercent)}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Est. runtime</span>
              <strong className="stat-value">{formatRuntime(data.runtimeSeconds)}</strong>
            </div>
          </div>
          <div className="control-sub">
            {[
              data.model,
              data.inputVoltage !== null && `${data.inputVoltage} V input`,
              data.replaceBattery && "Replace battery",
              `Updated ${formatTimeAgo(data.updatedAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </>
      ) : (
        !error && !data?.error && <p className="empty">Waiting for the first UPS reading…</p>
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
