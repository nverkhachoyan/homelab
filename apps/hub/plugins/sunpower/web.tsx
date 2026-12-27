import { Sun } from "lucide-react";
import { type PointerEvent, useId, useState } from "react";
import {
  Badge,
  Card,
  CardSkeleton,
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
const CHART_HEIGHT = 88;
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

function xFor(ms: number, start: number, end: number): number {
  return end > start ? ((ms - start) / (end - start)) * CURVE_WIDTH : CURVE_WIDTH / 2;
}

function yFor(kw: number, scaleMax: number): number {
  return CHART_HEIGHT - (scaleMax > 0 ? kw / scaleMax : 0) * (CHART_HEIGHT - 8) - 4;
}

function toPolyline(
  readings: ReadonlyArray<{ ms: number; kw: number }>,
  start: number,
  end: number,
  scaleMax: number,
): string {
  const points = readings.map(
    (r) => `${xFor(r.ms, start, end).toFixed(1)},${yFor(r.kw, scaleMax).toFixed(1)}`,
  );
  return points.length === 1 ? `${points[0]} ${points[0]}` : points.join(" ");
}

function EnergyCurve({ samples }: { samples: SolarHistoryResponse["samples"] }) {
  const gradientId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const parsed = samples
    .map((sample) => ({
      ms: Date.parse(sample.at),
      productionKw: sample.productionKw,
      consumptionKw: sample.consumptionKw,
    }))
    .filter((s) => s.productionKw !== null || s.consumptionKw !== null);

  if (parsed.length === 0) return <p className="empty">No production readings yet today.</p>;

  const solarReadings = parsed.flatMap(({ ms, productionKw }) =>
    productionKw === null ? [] : [{ ms, kw: productionKw }],
  );
  const homeReadings = parsed.flatMap(({ ms, consumptionKw }) =>
    consumptionKw === null ? [] : [{ ms, kw: consumptionKw }],
  );

  const start = parsed[0].ms;
  const end = parsed[parsed.length - 1].ms;
  const peakSolar = solarReadings.length > 0 ? Math.max(...solarReadings.map((r) => r.kw)) : 0;
  const peakHome = homeReadings.length > 0 ? Math.max(...homeReadings.map((r) => r.kw)) : 0;
  const scaleMax = Math.max(peakSolar, peakHome);

  const solarLine =
    solarReadings.length > 0 ? toPolyline(solarReadings, start, end, scaleMax) : null;
  const homeLine = homeReadings.length > 0 ? toPolyline(homeReadings, start, end, scaleMax) : null;
  const solarCoords = solarLine?.split(" ") ?? [];
  const firstX = solarCoords[0]?.split(",")[0];
  const lastX = solarCoords.at(-1)?.split(",")[0];

  const handlePointer = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const targetMs = start + ratio * (end - start);
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < parsed.length; i += 1) {
      const dist = Math.abs(parsed[i].ms - targetMs);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    setHoverIndex(best);
  };

  const active = hoverIndex !== null ? parsed[hoverIndex] : null;
  const activeX = active ? xFor(active.ms, start, end) : null;

  return (
    <figure className="solar-chart">
      <figcaption className="solar-chart-head">
        {active ? (
          <>
            <span className="solar-legend">
              {active.productionKw !== null && (
                <span className="solar-legend-item solar-chart-readout">
                  <span className="solar-swatch solar" />
                  {active.productionKw.toFixed(1)} kW
                </span>
              )}
              {active.consumptionKw !== null && (
                <span className="solar-legend-item solar-chart-readout">
                  <span className="solar-swatch home" />
                  {active.consumptionKw.toFixed(1)} kW
                </span>
              )}
            </span>
            <span>{formatClock(active.ms)}</span>
          </>
        ) : (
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
        )}
      </figcaption>
      <svg
        viewBox={`0 0 ${CURVE_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Solar production peaking at ${peakSolar.toFixed(1)} kW${homeLine ? `, home usage peaking at ${peakHome.toFixed(1)} kW` : ""}`}
        onPointerMove={handlePointer}
        onPointerDown={handlePointer}
        onPointerLeave={() => setHoverIndex(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          className="solar-grid-line"
          x1="0"
          x2={CURVE_WIDTH}
          y1={CHART_HEIGHT / 2}
          y2={CHART_HEIGHT / 2}
        />
        {solarLine && firstX && lastX && (
          <>
            <polygon
              fill={`url(#${gradientId})`}
              points={`${firstX},${CHART_HEIGHT} ${solarLine} ${lastX},${CHART_HEIGHT}`}
            />
            <polyline className="solar-line" points={solarLine} />
          </>
        )}
        {homeLine && <polyline className="solar-home-line" points={homeLine} />}
        {active && activeX !== null && (
          <>
            <line className="solar-cursor" x1={activeX} x2={activeX} y1="0" y2={CHART_HEIGHT} />
            {active.productionKw !== null && (
              <circle
                className="solar-dot solar"
                cx={activeX}
                cy={yFor(active.productionKw, scaleMax)}
                r="3.2"
              />
            )}
            {active.consumptionKw !== null && (
              <circle
                className="solar-dot home"
                cx={activeX}
                cy={yFor(active.consumptionKw, scaleMax)}
                r="3.2"
              />
            )}
          </>
        )}
      </svg>
      <div className="solar-chart-axis">
        <span>{formatClock(start)}</span>
        {end > start && <span>{formatClock(end)}</span>}
      </div>
    </figure>
  );
}

function DailyTotals({ days }: { days: SolarHistoryDay[] }) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  if (days.length === 0) return <p className="empty">No daily totals yet.</p>;

  const slots = Math.max(days.length, MIN_BAR_SLOTS);
  const max = Math.max(...days.map((d) => d.kwh));
  const columns = { gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` };
  const active = selectedIndex !== null ? days[selectedIndex] : null;

  const handleBarPointer = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(0.9999, (event.clientX - rect.left) / rect.width));
    const idx = Math.floor(ratio * slots);
    setSelectedIndex(idx < days.length ? idx : null);
  };

  return (
    <figure className="solar-chart" onPointerLeave={() => setSelectedIndex(null)}>
      <figcaption className="solar-chart-head">
        {active ? (
          <>
            <span className="solar-chart-readout">
              {formatDay(active.date)}: {formatKwh(active.kwh)}
              {active.consumedKwh !== undefined ? ` · Used ${formatKwh(active.consumedKwh)}` : ""}
            </span>
            {!active.complete && <span>Partial</span>}
          </>
        ) : (
          <>
            <span>Daily totals (kWh)</span>
            <span>
              {formatDay(days[0].date)} – {formatDay(days[days.length - 1].date)}
            </span>
          </>
        )}
      </figcaption>
      <div className="solar-bar-labels" style={columns}>
        {days.map((day, i) => (
          <span key={day.date} className={selectedIndex === i ? "active" : undefined}>
            {Math.round(day.kwh)}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${slots * BAR_SLOT} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Recent daily solar energy"
        onPointerMove={handleBarPointer}
        onPointerDown={handleBarPointer}
      >
        {days.map((day, i) => {
          const height = max > 0 ? Math.max(1, (day.kwh / max) * CHART_HEIGHT) : 1;
          const usedNote =
            day.consumedKwh !== undefined ? ` · Used ${formatKwh(day.consumedKwh)}` : "";
          const classes = ["solar-bar", !day.complete && "partial", selectedIndex === i && "active"]
            .filter(Boolean)
            .join(" ");
          return (
            <rect
              key={day.date}
              className={classes}
              x={i * BAR_SLOT + 1.5}
              y={CHART_HEIGHT - height}
              width={BAR_SLOT - 3}
              height={height}
              rx="1"
            >
              <title>
                {`${formatDay(day.date)}: ${formatKwh(day.kwh)}${usedNote}${day.complete ? "" : " (partial)"}`}
              </title>
            </rect>
          );
        })}
      </svg>
      <div className="solar-bar-labels" style={columns}>
        {days.map((day, i) => (
          <span key={day.date} className={selectedIndex === i ? "active" : undefined}>
            {Number(day.date.slice(-2))}
          </span>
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
        !error && !data?.error && <CardSkeleton stats rows={2} />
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
