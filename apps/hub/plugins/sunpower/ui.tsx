import { ChartColumn, Sun } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import {
  Card,
  CardSkeleton,
  formatWhen,
  type PluginUi,
  Reading,
  SegmentedControl,
  Stat,
  StatRow,
  usePolling,
} from "../../client/sdk";
import { describeProduction, describeUse } from "./sentence.js";
import type { SolarStatus } from "./types.js";
import { getHistory, getStatus, HISTORY_REFRESH_MS, type Range, STATUS_REFRESH_MS } from "./ui/api";
import { DailyTotals } from "./ui/DailyTotals";
import { EnergyCurve } from "./ui/EnergyCurve";
import { formatKwh } from "./ui/format";
import { HomeSolar } from "./ui/HomeSolar";
import { PanelsCard } from "./ui/PanelsCard";

const RANGES: { value: Range; label: string }[] = [
  { value: 14, label: "2 weeks" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
];

function TodayStats({ todayKwh, todayConsumedKwh, todayNetGridKwh: net }: SolarStatus) {
  return (
    <StatRow>
      <Stat
        label="Made today"
        value={todayKwh === null ? "—" : formatKwh(todayKwh)}
        detail={todayKwh === null && "From tomorrow"}
      />
      {todayConsumedKwh !== null && <Stat label="Used today" value={formatKwh(todayConsumedKwh)} />}
      {net !== null && (
        <Stat label={net > 0 ? "From the grid" : "To the grid"} value={formatKwh(Math.abs(net))} />
      )}
    </StatRow>
  );
}

function NowCard() {
  const { data, error } = usePolling(getStatus, STATUS_REFRESH_MS);
  const { data: history, error: historyError } = usePolling(getHistory[14], HISTORY_REFRESH_MS);
  return (
    <Card icon={Sun} title="Right now" error={error ?? data?.error ?? historyError}>
      {data?.updatedAt ? (
        <>
          <Reading
            value={describeProduction(data)}
            detail={data.online ? describeUse(data) : `Last seen ${formatWhen(data.updatedAt)}`}
          />
          <TodayStats {...data} />
        </>
      ) : (
        !error && !data?.error && <CardSkeleton stats rows={2} />
      )}
      {history && <EnergyCurve samples={history.samples} />}
    </Card>
  );
}

function DaysCard() {
  const [range, setRange] = useState<Range>(14);
  const { data: recent, error } = usePolling(getHistory[14], HISTORY_REFRESH_MS);
  const { data: ranged, error: rangedError } = usePolling(getHistory[range], HISTORY_REFRESH_MS);
  const history = ranged ?? recent;
  return (
    <Card icon={ChartColumn} title="Day by day" error={error ?? rangedError}>
      <SegmentedControl<Range>
        label="How many days"
        options={RANGES}
        value={range}
        onChange={setRange}
      />
      {history ? (
        <View aria-busy={!ranged} style={{ opacity: ranged ? 1 : 0.5 }}>
          <DailyTotals days={history.days} />
        </View>
      ) : (
        !error && <CardSkeleton rows={3} />
      )}
    </Card>
  );
}

function PanelDetails() {
  const { data } = usePolling(getStatus, STATUS_REFRESH_MS);
  return data?.updatedAt ? <PanelsCard solar={data} /> : null;
}

export default {
  label: "Solar Energy",
  icon: Sun,
  section: "solar",
  cards: [NowCard, DaysCard, PanelDetails],
  home: { energy: HomeSolar },
} satisfies PluginUi;
