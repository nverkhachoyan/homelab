import { Wind } from "lucide-react-native";
import { Button, formatCountdown, formatSeconds, formatWhen, HomeCard } from "../../../client/sdk";
import { describeOil } from "./describe";
import { useDiffuser } from "./useDiffuser";

export function HomeScent() {
  const { polled, data, mode, isReachable, sprayLeftMs, busy, failure, send, ...scent } =
    useDiffuser();
  const card = { polled, icon: Wind, title: "Scent", section: "devices" } as const;
  if (!data) return <HomeCard {...card} value={null} />;

  const { diffuser, automation, warnings } = data;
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
  const value = isSpraying ? "Spraying" : mode === "on" ? "On" : mode === "auto" ? "Auto" : "Off";
  const detailProps = isSpraying
    ? { detail: `${formatCountdown(sprayLeftMs)} left` }
    : warnings.length > 0
      ? { detail: "Check device settings", detailColor: "warn" as const }
      : describeOil(diffuser);
  return (
    <HomeCard {...card} value={value} {...detailProps} {...failed}>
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
