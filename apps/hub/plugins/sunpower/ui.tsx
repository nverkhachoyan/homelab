import { Sun } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  formatTimeAgo,
  type PluginUi,
  pluginApi,
  SegmentedControl,
  Subsection,
  Text,
  Tile,
  usePolling,
  useTheme,
} from "../../client/sdk";
import type { SolarArrayStatus, SolarHistoryResponse, SolarStatus } from "./types.js";
import { DailyTotals } from "./ui/DailyTotals";
import { EnergyCurve } from "./ui/EnergyCurve";
import { formatKw, formatKwh } from "./ui/format";

const STATUS_REFRESH_MS = 60_000;
const HISTORY_REFRESH_MS = 5 * 60_000;
const BALANCED_KW = 0.05;
const BALANCED_KWH = 0.05;

const api = pluginApi("sunpower");
const getStatus = () => api.get<SolarStatus>("status");

type Range = 14 | 30 | 90;

const RANGES: { value: Range; label: string }[] = [
  { value: 14, label: "14d" },
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
];
const getHistory: Record<Range, () => Promise<SolarHistoryResponse>> = {
  14: () => api.get("history?days=14"),
  30: () => api.get("history?days=30"),
  90: () => api.get("history?days=90"),
};

function describeGrid(kw: number): string {
  if (kw < -BALANCED_KW) return `Exporting ${formatKw(-kw)}`;
  if (kw > BALANCED_KW) return `Importing ${formatKw(kw)}`;
  return "Balanced";
}

function describeNetKwh(kwh: number): string {
  if (kwh < -BALANCED_KWH) return `Net −${formatKwh(-kwh)} today`;
  if (kwh > BALANCED_KWH) return `Net +${formatKwh(kwh)} today`;
  return "Balanced today";
}

function SolarBadge({ solar }: { solar: SolarStatus }) {
  if (!solar.online) return <Badge tone="err">Offline</Badge>;
  return solar.activePanels > 0 ? (
    <Badge tone="ok">Producing</Badge>
  ) : (
    <Badge tone="muted">Not producing</Badge>
  );
}

interface StatProps {
  label: string;
  value: string;
  detail?: string | false;
  accent?: boolean;
}

function Stat({ label, value, detail, accent }: StatProps) {
  return (
    <View style={styles.stat}>
      <Text color="muted" size={12}>
        {label}
      </Text>
      <Text color={accent ? "accent" : "text"} size={17} weight="600" style={styles.statValue}>
        {value}
      </Text>
      {detail && (
        <Text color="muted" size={12}>
          {detail}
        </Text>
      )}
    </View>
  );
}

function ArrayRow({ array }: { array: SolarArrayStatus }) {
  const { colors } = useTheme();
  const details = [
    array.todayKwh !== null && `${formatKwh(array.todayKwh)} today`,
    array.lifetimeKwh !== null && `${formatKwh(array.lifetimeKwh)} all time`,
    array.panelCount > 0 ? `${array.activePanels}/${array.panelCount} panels` : "0 panels",
  ].filter(Boolean);

  return (
    <View style={[styles.array, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <View style={styles.arrayText}>
        <Text size={13.5} weight="500">
          {array.name}
        </Text>
        <Text color={array.error ? "err" : "muted"} size={12}>
          {array.error ?? details.join(" · ")}
        </Text>
      </View>
      {array.online ? (
        <Badge tone={array.activePanels > 0 ? "ok" : "muted"}>
          {array.productionKw === null ? "—" : formatKw(array.productionKw)}
        </Badge>
      ) : (
        <Badge tone="err">Offline</Badge>
      )}
    </View>
  );
}

function SolarStats({ solar }: { solar: SolarStatus }) {
  const { productionKw, todayKwh, lifetimeKwh, houseMeterKw, consumptionKw } = solar;
  const { todayNetGridKwh, todayConsumedKwh, panelCount, activePanels, updatedAt } = solar;
  const panels =
    panelCount > 0
      ? `${activePanels} of ${panelCount} panels producing`
      : "No panels reporting yet";
  return (
    <>
      <View style={styles.stats}>
        <Stat label="Now" value={productionKw === null ? "—" : formatKw(productionKw)} accent />
        <Stat
          label="Today"
          value={todayKwh === null ? "—" : formatKwh(todayKwh)}
          detail={todayKwh === null && "From tomorrow"}
        />
        <Stat label="All time" value={lifetimeKwh === null ? "—" : formatKwh(lifetimeKwh)} />
      </View>
      {(houseMeterKw !== null || consumptionKw !== null) && (
        <View style={styles.stats}>
          {houseMeterKw !== null && (
            <Stat
              label="Grid"
              value={describeGrid(houseMeterKw)}
              detail={todayNetGridKwh !== null && describeNetKwh(todayNetGridKwh)}
            />
          )}
          {consumptionKw !== null && (
            <Stat
              label="Home using"
              value={formatKw(consumptionKw)}
              detail={todayConsumedKwh !== null && `${formatKwh(todayConsumedKwh)} today`}
            />
          )}
        </View>
      )}
      <Text color="muted" size={12.5}>
        {updatedAt ? `${panels} · Updated ${formatTimeAgo(updatedAt)}` : panels}
      </Text>
    </>
  );
}

function SolarCard() {
  const [range, setRange] = useState<Range>(14);
  const { data, error } = usePolling(getStatus, STATUS_REFRESH_MS);
  const { data: recent, error: recentError } = usePolling(getHistory[14], HISTORY_REFRESH_MS);
  const { data: ranged, error: rangedError } = usePolling(getHistory[range], HISTORY_REFRESH_MS);
  const history = ranged ?? recent;

  return (
    <Card
      icon={Sun}
      title="Solar"
      error={error ?? data?.error ?? recentError ?? rangedError}
      action={data && <SolarBadge solar={data} />}
    >
      {data?.updatedAt ? (
        <SolarStats solar={data} />
      ) : (
        !error && !data?.error && <CardSkeleton stats rows={2} />
      )}
      {data?.updatedAt && data.arrays && data.arrays.length > 1 && (
        <Subsection label="Arrays">
          {data.arrays.map((array) => (
            <ArrayRow key={array.id} array={array} />
          ))}
        </Subsection>
      )}
      {history && (
        <Subsection>
          <EnergyCurve samples={(recent ?? history).samples} />
          <SegmentedControl<Range>
            label="Daily totals range"
            options={RANGES}
            value={range}
            onChange={setRange}
          />
          <View aria-busy={!ranged} style={{ opacity: ranged ? 1 : 0.5 }}>
            <DailyTotals days={history.days} />
          </View>
        </Subsection>
      )}
    </Card>
  );
}

function SolarTile() {
  const { data } = usePolling(getStatus, STATUS_REFRESH_MS);
  const isOffline = data?.online === false;
  const production = data?.productionKw == null ? "—" : formatKw(data.productionKw);
  return (
    <Tile
      icon={Sun}
      label="Solar"
      value={isOffline ? "Offline" : production}
      detail={data?.todayKwh != null && `${formatKwh(data.todayKwh)} today`}
      tone={isOffline ? "err" : undefined}
    />
  );
}

export default {
  icon: Sun,
  section: "system",
  cards: [SolarCard],
  tiles: [SolarTile],
} satisfies PluginUi;

const styles = StyleSheet.create({
  stats: { flexDirection: "row", gap: 12 },
  stat: { flex: 1, minWidth: 0, gap: 2 },
  statValue: { letterSpacing: -0.3, fontVariant: ["tabular-nums"] },
  array: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 7,
  },
  arrayText: { flex: 1, minWidth: 0, gap: 2 },
});
