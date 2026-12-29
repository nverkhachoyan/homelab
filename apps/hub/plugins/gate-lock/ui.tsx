import { Lock } from "lucide-react-native";
import { Badge, Card, CardSkeleton, type PluginUi, Tile, usePolling } from "../../client/sdk";
import { getStatus } from "./ui/api";
import { describeLock } from "./ui/describe";
import { LockPanel } from "./ui/LockPanel";

const TOPIC = { topic: "gate-lock" };
const REFRESH_MS = 60_000;

function LockCard() {
  const polled = usePolling(getStatus, REFRESH_MS, TOPIC);
  const { data, error } = polled;
  const description = data && describeLock(data);
  return (
    <Card
      icon={Lock}
      title={data?.name ?? "Gate"}
      error={error}
      action={description && <Badge tone={description.tone}>{description.text}</Badge>}
    >
      {data ? <LockPanel polled={polled} status={data} /> : !error && <CardSkeleton rows={1} />}
    </Card>
  );
}

function LockTile() {
  const { data } = usePolling(getStatus, REFRESH_MS, TOPIC);
  const description = data && describeLock(data);
  return (
    <Tile
      icon={Lock}
      label={data?.name ?? "Gate"}
      value={description?.text ?? "—"}
      detail={data?.batteryPercent != null && `Battery ${data.batteryPercent}%`}
      tone={description?.tone === "warn" ? "warn" : undefined}
    />
  );
}

export default {
  icon: Lock,
  section: "devices",
  cards: [LockCard],
  tiles: [LockTile],
} satisfies PluginUi;
