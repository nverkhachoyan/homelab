import { Lock } from "lucide-react-native";
import { Card, CardSkeleton, formatWhen, type PluginUi, Text, Tile } from "../../client/sdk";
import type { LockStatus } from "./types.js";
import { GatePanel } from "./ui/GatePanel";
import { useGate } from "./ui/useGate";

function describeExtras({ batteryPercent, lastUnlock }: LockStatus): string {
  return [
    lastUnlock && `Last unlocked by ${lastUnlock.by ?? "the hub"}, ${formatWhen(lastUnlock.at)}`,
    batteryPercent !== null && `Battery ${batteryPercent}%`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function LockCard() {
  const gate = useGate();
  const { status, error } = gate;
  const extras = status && describeExtras(status);
  return (
    <Card icon={Lock} title={status?.name ?? "Gate"} error={status ? null : error}>
      {status ? <GatePanel gate={gate} /> : !error && <CardSkeleton rows={1} />}
      {extras && (
        <Text color="muted" size={12.5}>
          {extras}
        </Text>
      )}
    </Card>
  );
}

function LockTile() {
  const { status, view } = useGate();
  return (
    <Tile
      icon={Lock}
      label={status?.name ?? "Gate"}
      value={view?.title ?? "—"}
      detail={view?.detail}
      tone={view?.tone === "warn" ? "warn" : undefined}
    />
  );
}

export default {
  icon: Lock,
  section: "devices",
  cards: [LockCard],
  tiles: [LockTile],
} satisfies PluginUi;
