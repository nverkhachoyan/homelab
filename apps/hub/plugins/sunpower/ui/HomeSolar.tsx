import { Sun } from "lucide-react-native";
import { formatWhen, HomeCard, usePolling } from "../../../client/sdk";
import { describeProduction, describeUse } from "../sentence.js";
import { getHistory, getStatus, HISTORY_REFRESH_MS, STATUS_REFRESH_MS } from "./api";
import { formatKwh } from "./format";
import { MiniCurve } from "./MiniCurve";

export function HomeSolar() {
  const polled = usePolling(getStatus, STATUS_REFRESH_MS);
  const { data: history } = usePolling(getHistory[14], HISTORY_REFRESH_MS);
  const { data } = polled;
  const card = { polled, icon: Sun, title: "Solar", section: "system" } as const;
  if (!data) {
    return (
      <HomeCard {...card} value={null}>
        <MiniCurve samples={[]} />
      </HomeCard>
    );
  }
  const { online, todayKwh, updatedAt } = data;
  return (
    <HomeCard
      {...card}
      value={describeProduction(data)}
      detail={online ? describeUse(data) : updatedAt && `Last seen ${formatWhen(updatedAt)}`}
      aside={todayKwh !== null && `${formatKwh(todayKwh)} today`}
    >
      <MiniCurve samples={history?.samples ?? []} />
    </HomeCard>
  );
}
