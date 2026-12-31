import { Thermometer } from "lucide-react-native";
import {
  Button,
  formatWhen,
  HomeCard,
  openSection,
  useCanControl,
  useIsConnected,
  usePolling,
} from "../../../client/sdk";
import { getStatus, PLUGIN_ID, REFRESH_MS } from "./api";
import { describeMode } from "./describe";
import { TargetStepper } from "./TargetStepper";
import { useTarget } from "./useTarget";

export function HomeThermostat() {
  const polled = usePolling(getStatus, REFRESH_MS, { topic: PLUGIN_ID });
  const setpoint = useTarget(polled);
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const { data } = polled;
  const card = { polled, icon: Thermometer, title: "Thermostat", section: "devices" } as const;

  if (!data) return <HomeCard {...card} value={null} />;
  const { online, currentTempF, targetTempF, mode, updatedAt } = data;
  if (!online) {
    return (
      <HomeCard
        {...card}
        value="Offline"
        detail={updatedAt && `Last seen ${formatWhen(updatedAt)}`}
      >
        <Button disabled={!isConnected} onPress={() => void polled.refresh()}>
          Try again
        </Button>
      </HomeCard>
    );
  }
  const value = currentTempF === null ? "—" : `${currentTempF}° inside`;
  const { value: target, failed } = setpoint;
  if (mode === "off" || target === null) {
    return (
      <HomeCard {...card} value={value} detail={describeMode(data)}>
        {canControl && (
          <Button role="link" onPress={() => openSection("devices")}>
            Turn on…
          </Button>
        )}
      </HomeCard>
    );
  }
  if (!canControl) {
    return <HomeCard {...card} value={value} detail={`${describeMode(data)} ${target}°`} />;
  }
  return (
    <HomeCard
      {...card}
      value={value}
      detail={failed === null ? describeMode(data) : `Didn't change. Still set to ${targetTempF}°.`}
      detailColor={failed === null ? undefined : "err"}
    >
      <TargetStepper setpoint={setpoint} disabled={!isConnected} />
    </HomeCard>
  );
}
