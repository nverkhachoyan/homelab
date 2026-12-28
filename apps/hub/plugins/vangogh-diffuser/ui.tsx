import { Wind } from "lucide-react-native";
import { Badge, Card, CardSkeleton, type PluginUi, Tile, usePolling } from "../../client/sdk";
import { getOverview } from "./ui/api";
import { DiffuserPanel } from "./ui/DiffuserPanel";
import { ScentAutomationPanel } from "./ui/ScentAutomationPanel";

const TOPIC = { topic: "vangogh-diffuser" };
const REFRESH_MS = 60_000;

function DiffuserCard() {
  const polled = usePolling(getOverview, REFRESH_MS, TOPIC);
  const { data, error } = polled;
  return (
    <Card
      icon={Wind}
      title="Scent"
      error={error}
      action={data && !data.diffuser.bridgeOnline && <Badge tone="err">Bridge offline</Badge>}
    >
      {data ? (
        <>
          <DiffuserPanel polled={polled} data={data} />
          <ScentAutomationPanel polled={polled} automation={data.automation} />
        </>
      ) : (
        !error && <CardSkeleton rows={2} />
      )}
    </Card>
  );
}

function DiffuserTile() {
  const { data } = usePolling(getOverview, REFRESH_MS, TOPIC);
  const diffuser = data?.diffuser;
  const isReachable = diffuser?.bridgeOnline && diffuser.online;
  return (
    <Tile
      icon={Wind}
      label="Scent"
      value={!diffuser ? "—" : !isReachable ? "Offline" : diffuser.power ? "On" : "Off"}
      detail={diffuser?.oilPercent != null && `Oil ${diffuser.oilPercent}%`}
      tone={diffuser && (!isReachable || diffuser.isLowOnOil) ? "warn" : undefined}
    />
  );
}

export default {
  icon: Wind,
  section: "devices",
  cards: [DiffuserCard],
  tiles: [DiffuserTile],
} satisfies PluginUi;
