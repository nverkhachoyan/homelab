import { Blinds } from "lucide-react-native";
import {
  Button,
  formatWhen,
  HomeCard,
  type Polled,
  Stepper,
  useCanControl,
  useIsConnected,
} from "../../../client/sdk";
import type { MatterOverview, ScheduledBlinds } from "../types.js";
import { PLUGIN_ID } from "./api";
import { useBlinds } from "./useBlinds";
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
  const { position, isMoving, isStopping, failure, stop } = useBlinds(blinds, onChange);
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { name, online, openPercent, batteryPercent, updatedAt } = blinds;
  const card = { polled, icon: Blinds, title: name, section: "devices" } as const;

  if (!online && !position.pending) {
    return (
      <HomeCard
        {...card}
        value="Offline"
        detail={updatedAt && `Last seen ${formatWhen(updatedAt)}`}
      />
    );
  }
  const isClosed = openPercent === 0;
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
            disabled={!isConnected || isStopping}
            onPress={stop}
          >
            Stop
          </Button>
        ) : (
          <Button
            size="sm"
            label={`${isClosed ? "Open" : "Close"} ${name}`}
            disabled={!isConnected}
            onPress={() => position.want(isClosed ? 100 : 0)}
          >
            {isClosed ? "Open" : "Close"}
          </Button>
        ))
      }
    >
      {canControl && (
        <Stepper
          compact
          setpoint={position}
          lessLabel={`Close ${name} a little`}
          moreLabel={`Open ${name} a little`}
          disabled={!isConnected}
          format={(value) => `${value}%`}
        />
      )}
    </HomeCard>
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
