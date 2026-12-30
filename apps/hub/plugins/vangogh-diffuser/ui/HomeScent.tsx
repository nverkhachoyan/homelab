import { Wind } from "lucide-react-native";
import { Button, formatCountdown, formatSeconds, formatWhen, HomeCard } from "../../../client/sdk";
import { describeOil } from "./describe";
import { useDiffuser } from "./useDiffuser";

export function HomeScent() {
  const { polled, data, isReachable, sprayLeftMs, busy, failure, send, ...scent } = useDiffuser();
  const card = { polled, icon: Wind, title: "Scent", section: "devices" } as const;
  if (!data) return <HomeCard {...card} value={null} />;

  const { diffuser, automation } = data;
  const failed = failure !== null && { detail: failure, detailColor: "err" as const };
  if (!isReachable) {
    const seen = diffuser.updatedAt && `Last seen ${formatWhen(diffuser.updatedAt)}`;
    return (
      <HomeCard {...card} value="Offline" detail={seen} {...failed}>
        <Button loading={busy} disabled={!scent.isConnected} onPress={scent.tryAgain}>
          Try again
        </Button>
      </HomeCard>
    );
  }
  const isSpraying = sprayLeftMs !== null;
  return (
    <HomeCard
      {...card}
      value={isSpraying ? "Spraying" : diffuser.power ? "On" : "Off"}
      {...(isSpraying ? { detail: `${formatCountdown(sprayLeftMs)} left` } : describeOil(diffuser))}
      {...failed}
    >
      {scent.canControl && (
        <Button
          loading={busy}
          disabled={!scent.isConnected}
          onPress={() => send(isSpraying || diffuser.power ? "off" : "burst")}
        >
          {isSpraying
            ? "Stop"
            : diffuser.power
              ? "Turn off"
              : `Spray ${formatSeconds(automation.burstSeconds)}`}
        </Button>
      )}
    </HomeCard>
  );
}
