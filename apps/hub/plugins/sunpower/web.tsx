import { Sun } from "lucide-react";
import {
  Badge,
  Card,
  formatTimeAgo,
  type PluginUi,
  pluginApi,
  Tile,
  usePolling,
} from "../../web/sdk";
import type {
  SolarArrayStatus,
  SolarHistoryDay,
  SolarHistoryResponse,
  SolarStatus,
} from "./types.js";
import "./sunpower.css";

const GRID_DEADBAND_KW = 0.05;
const CHART_HEIGHT = 80;
const CURVE_WIDTH = 320;
const BAR_SLOT = 10;
const MIN_BAR_SLOTS = 7;

function SolarBadge({ solar }: { solar: SolarStatus }) {
  if (!solar.online) return <Badge tone="err">Offline</Badge>;
  return solar.activePanels > 0 ? (
    <Badge tone="ok">Producing</Badge>
  ) : (
    <Badge tone="muted">Not producing</Badge>
  );
}

function formatKwh(kwh: number): string {
  return kwh >= 1000 ? `${(kwh / 1000).toFixed(1)} MWh` : `${kwh.toFixed(1)} kWh`;
}

function describeGrid(kw: number): string {
  if (kw < -GRID_DEADBAND_KW) return `Exporting ${Math.abs(kw).toFixed(1)} kW`;
  if (kw > GRID_DEADBAND_KW) return `Importing ${kw.toFixed(1)} kW`;
  return "Balanced 0.0 kW";
}

function describeNetKwh(kwh: number): string {
  if (kwh < -0.05) return `Net -${formatKwh(Math.abs(kwh))} today`;
  if (kwh > 0.05) return `Net +${formatKwh(kwh)} today`;
  return "Balanced today";
}

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString([], { month: "short", day: "numeric" });
}

function toPolyline(
  readings: ReadonlyArray<{ ms: number; kw: number }>,
  start: number,
  end: number,
  scaleMax: number,
): string {
  const points = readings.map((r) => {
    const x = end > start ? ((r.ms - start) / (end - start)) * CURVE_WIDTH : CURVE_WIDTH / 2;
    const y = CHART_HEIGHT - (scaleMax > 0 ? r.kw / scaleMax : 0) * (CHART_HEIGHT - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return points.length === 1 ? `${points[0]} ${points[0]}` : points.join(" ");
}

function EnergyCurve({ samples }: { samples: SolarHistoryResponse["samples"] }) {
  const solarReadings = samples.flatMap(({ at, productionKw }) =>
    productionKw === null ? [] : [{ ms: Date.parse(at), kw: productionKw }],
  );
  const homeReadings = samples.flatMap(({ at, consumptionKw }) =>
    consumptionKw === null ? [] : [{ ms: Date.parse(at), kw: consumptionKw }],
  );
  const allTimes = [...solarReadings, ...homeReadings].map((r) => r.ms);
  if (allTimes.length === 0) return <p className="empty">No production readings yet today.</p>;

  const start = Math.min(...allTimes);
  const end = Math.max(...allTimes);
  const peakSolar = solarReadings.length > 0 ? Math.max(...solarReadings.map((r) => r.kw)) : 0;
  const peakHome = homeReadings.length > 0 ? Math.max(...homeReadings.map((r) => r.kw)) : 0;
  const scaleMax = Math.max(peakSolar, peakHome);

  const solarLine =
    solarReadings.length > 0 ? toPolyline(solarReadings, start, end, scaleMax) : null;
  const homeLine = homeReadings.length > 0 ? toPolyline(homeReadings, start, end, scaleMax) : null;
  const solarCoords = solarLine?.split(" ") ?? [];
  const firstX = solarCoords[0]?.split(",")[0];
  const lastX = solarCoords.at(-1)?.split(",")[0];

  return (
    <figure className="solar-chart">
      <figcaption className="solar-chart-head">
        <span className="solar-legend">
          <span className="solar-legend-item">
            <span className="solar-swatch solar" />
            Solar · peak {peakSolar.toFixed(1)} kW
          </span>
          {homeLine && (
            <span className="solar-legend-item">
              <span className="solar-swatch home" />
              Home · peak {peakHome.toFixed(1)} kW
            </span>
          )}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${CURVE_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Solar production peaking at ${peakSolar.toFixed(1)} kW${homeLine ? `, home usage peaking at ${peakHome.toFixed(1)} kW` : ""}`}
      >
        {solarLine && firstX && lastX && (
          <>
            <polygon
              className="solar-area"
              points={`${firstX},${CHART_HEIGHT} ${solarLine} ${lastX},${CHART_HEIGHT}`}
            />
            <polyline className="solar-line" points={solarLine} />
          </>
        )}
        {homeLine && <polyline className="solar-home-line" points={homeLine} />}
      </svg>
      <div className="solar-chart-axis">
        <span>{formatClock(start)}</span>
        {end > start && <span>{formatClock(end)}</span>}
      </div>
    </figure>
  );
}

function DailyTotals({ days }: { days: SolarHistoryDay[] }) {
  if (days.length === 0) return <p className="empty">No daily totals yet.</p>;

  const slots = Math.max(days.length, MIN_BAR_SLOTS);
  const max = Math.max(...days.map((d) => d.kwh));
  const columns = { gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` };

  return (
    <figure className="solar-chart">
      <figcaption className="solar-chart-head">
        <span>Daily totals (kWh)</span>
        <span>
          {formatDay(days[0].date)} – {formatDay(days[days.length - 1].date)}
        </span>
      </figcaption>
      <div className="solar-bar-labels" style={columns}>
        {days.map((day) => (
          <span key={day.date}>{Math.round(day.kwh)}</span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${slots * BAR_SLOT} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Recent daily solar energy"
      >
        {days.map((day, i) => {
          const height = max > 0 ? Math.max(1, (day.kwh / max) * CHART_HEIGHT) : 1;
          const usedNote =
            day.consumedKwh !== undefined ? ` · Used ${formatKwh(day.consumedKwh)}` : "";
          return (
            <rect
              key={day.date}
              className={day.complete ? "solar-bar" : "solar-bar partial"}
              x={i * BAR_SLOT + 1.5}
              y={CHART_HEIGHT - height}
              width={BAR_SLOT - 3}
              height={height}
            >
              <title>
                {`${formatDay(day.date)}: ${formatKwh(day.kwh)}${usedNote}${day.complete ? "" : " (partial)"}`}
              </title>
            </rect>
          );
        })}
      </svg>
      <div className="solar-bar-labels" style={columns}>
        {days.map((day) => (
          <span key={day.date}>{Number(day.date.slice(-2))}</span>
        ))}
      </div>
    </figure>
  );
}

function ArrayRow({ array }: { array: SolarArrayStatus }) {
  const details = [
    array.todayKwh !== null ? `${formatKwh(array.todayKwh)} today` : null,
    array.lifetimeKwh !== null ? formatKwh(array.lifetimeKwh) : null,
    array.panelCount > 0 ? `${array.activePanels}/${array.panelCount} panels` : "0 panels",
  ].filter((part): part is string => part !== null);

  return (
    <div className="feed-item">
      <div className="feed-main">
        <span className="feed-text">{array.name}</span>
        <span className="feed-meta">{array.error ?? details.join(" · ")}</span>
      </div>
      {!array.online ? (
        <Badge tone="err">Offline</Badge>
      ) : (
        <Badge tone={array.activePanels > 0 ? "ok" : "muted"}>
          {array.productionKw === null ? "—" : `${array.productionKw.toFixed(1)} kW`}
        </Badge>
      )}
    </div>
  );
}

const getStatus = () => pluginApi("sunpower").get<SolarStatus>("status");
const getHistory = () => pluginApi("sunpower").get<SolarHistoryResponse>("history");

function SolarCard() {
  const { data, error } = usePolling(getStatus, 60_000);
  const { data: history, error: historyError } = usePolling(getHistory, 5 * 60_000);
  const hasReading = Boolean(data?.updatedAt);

  return (
    <Card
      icon={Sun}
      title="Solar"
      error={error ?? data?.error ?? historyError}
      action={data && <SolarBadge solar={data} />}
    >
      {data && hasReading ? (
        <>
          <div className="stats-row">
            <div className="stat-box">
              <span className="stat-label">Now</span>
              <strong className="stat-value accent">
                {data.productionKw === null ? "—" : `${data.productionKw.toFixed(1)} kW`}
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Today</span>
              <strong className="stat-value">
                {data.todayKwh === null ? "—" : formatKwh(data.todayKwh)}
              </strong>
              {data.todayKwh === null && <span className="stat-sub">From tomorrow</span>}
            </div>
            <div className="stat-box">
              <span className="stat-label">All time</span>
              <strong className="stat-value">
                {data.lifetimeKwh === null ? "—" : formatKwh(data.lifetimeKwh)}
              </strong>
            </div>
          </div>
          {(data.houseMeterKw !== null || data.consumptionKw !== null) && (
            <div className="stats-row">
              {data.houseMeterKw !== null && (
                <div className="stat-box">
                  <span className="stat-label">Grid</span>
                  <strong className="stat-value">{describeGrid(data.houseMeterKw)}</strong>
                  {data.todayNetGridKwh !== null && (
                    <span className="stat-sub">{describeNetKwh(data.todayNetGridKwh)}</span>
                  )}
                </div>
              )}
              {data.consumptionKw !== null && (
                <div className="stat-box">
                  <span className="stat-label">Home using</span>
                  <strong className="stat-value">{data.consumptionKw.toFixed(1)} kW</strong>
                  {data.todayConsumedKwh !== null && (
                    <span className="stat-sub">{formatKwh(data.todayConsumedKwh)} today</span>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="control-sub">
            {data.panelCount > 0
              ? `${data.activePanels} of ${data.panelCount} panels producing`
              : "No panels reporting yet"}
            {data.updatedAt && ` · Updated ${formatTimeAgo(data.updatedAt)}`}
          </div>
          {data.arrays && data.arrays.length > 1 && (
            <div className="subsection">
              <span className="sub-label">Arrays</span>
              <div className="feed-list">
                {data.arrays.map((array) => (
                  <ArrayRow key={array.id} array={array} />
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        !error && !data?.error && <p className="empty">Waiting for the first solar reading…</p>
      )}
      {history && (
        <div className="subsection">
          <EnergyCurve samples={history.samples} />
          <DailyTotals days={history.days} />
        </div>
      )}
    </Card>
  );
}

function SolarTile() {
  const { data } = usePolling(getStatus, 60_000);
  return (
    <Tile
      icon={Sun}
      label="Solar"
      value={
        data && !data.online
          ? "Offline"
          : data?.productionKw == null
            ? "—"
            : `${data.productionKw.toFixed(1)} kW`
      }
      detail={data?.todayKwh != null && `${formatKwh(data.todayKwh)} today`}
      tone={data && !data.online ? "err" : undefined}
    />
  );
}

export default {
  icon: Sun,
  section: "system",
  cards: [SolarCard],
  tiles: [SolarTile],
} satisfies PluginUi;
