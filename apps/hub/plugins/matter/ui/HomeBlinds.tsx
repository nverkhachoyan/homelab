import { Blinds } from "lucide-react-native";
import {
  Button,
  formatWhen,
  HomeCard,
  type Polled,
  useCanControl,
  useChange,
  useIsConnected,
} from "../../../client/sdk";
import type { BlindsCommand, MatterOverview, ScheduledBlinds } from "../types.js";
import { controlBlinds, PLUGIN_ID } from "./api";
import { useMatter } from "./useMatter";

const LOW_BATTERY_PERCENT = 15;

function describePosition(openPercent: number | null): string {
  if (openPercent === null) return "Not known";
  if (openPercent === 0) return "Closed";
  return openPercent === 100 ? "Open" : `${openPercent}%`;
}

interface HomeBlindProps {
  polled: Polled<MatterOverview>;
  blinds: ScheduledBlinds;
  onChange(blinds: ScheduledBlinds): void;
}

function HomeBlind({ polled, blinds, onChange }: HomeBlindProps) {
  const move = useChange();
  const stop = useChange();
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { id, name, online, openPercent, batteryPercent, updatedAt } = blinds;
  const card = { polled, icon: Blinds, title: name, section: "devices" } as const;

  if (!online && !move.busy) {
    return (
      <HomeCard
        {...card}
        value="Offline"
        detail={updatedAt && `Last seen ${formatWhen(updatedAt)}`}
      />
    );
  }
  const send = async (command: BlindsCommand) => onChange(await controlBlinds(id, command));
  const isMoving = blinds.moving || move.busy;
  const isClosed = openPercent === 0;
  const failure = move.failure ?? stop.failure;
  const isLow = batteryPercent !== null && batteryPercent <= LOW_BATTERY_PERCENT;
  return (
    <HomeCard
      {...card}
      value={isMoving ? "Moving" : describePosition(openPercent)}
      detail={failure ?? (isLow && `Battery is low (${batteryPercent}%)`)}
      detailColor={failure ? "err" : "warn"}
      trailing={
        canControl &&
        (isMoving ? (
          <Button
            size="sm"
            label={`Stop ${name}`}
            disabled={!isConnected || stop.busy}
            onPress={() => stop.run(() => send({ action: "stop" }), "It didn't stop")}
          >
            Stop
          </Button>
        ) : (
          <Button
            size="sm"
            label={`${isClosed ? "Open" : "Close"} ${name}`}
            disabled={!isConnected}
            onPress={() =>
              move.run(() => send({ action: isClosed ? "open" : "close" }), "It didn't move")
            }
          >
            {isClosed ? "Open" : "Close"}
          </Button>
        ))
      }
    />
  );
}

export function HomeBlinds() {
  const { polled, data, updateBlinds } = useMatter();
  if (!data) {
    return <HomeCard polled={polled} icon={Blinds} title="Blinds" section="devices" value={null} />;
  }
  return data.blinds.map((blinds) => (
    <HomeBlind key={blinds.id} polled={polled} blinds={blinds} onChange={updateBlinds} />
  ));
}
