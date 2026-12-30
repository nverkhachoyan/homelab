import { Droplets } from "lucide-react-native";
import {
  Button,
  formatCountdown,
  formatSeconds,
  formatTimeAgo,
  formatWhen,
  Meter,
  type MeterTone,
  Reading,
  Switch,
} from "../../../client/sdk";
import type { DiffuserOverview } from "../types.js";
import type { DiffuserControl } from "./useDiffuser";

const NEARLY_EMPTY_PERCENT = 5;

function describeLevel(percent: number, isLow: boolean): { detail?: string; tone?: MeterTone } {
  if (percent <= NEARLY_EMPTY_PERCENT) return { detail: "Nearly empty", tone: "err" };
  return isLow ? { detail: "Running low", tone: "warn" } : {};
}

interface DiffuserPanelProps {
  control: DiffuserControl;
  data: DiffuserOverview;
}

export function DiffuserPanel({ control, data }: DiffuserPanelProps) {
  const { isReachable, sprayLeftMs, canControl, isConnected, busy, failure, send } = control;
  const { diffuser, automation } = data;
  const isSpraying = sprayLeftMs !== null;
  const disabled = busy || !isConnected;

  if (!isReachable) {
    return (
      <>
        <Reading
          value="Offline"
          detail={failure ?? (diffuser.updatedAt && `Last seen ${formatWhen(diffuser.updatedAt)}`)}
          detailColor={failure ? "err" : undefined}
        />
        <Button loading={busy} disabled={!isConnected} onPress={control.tryAgain}>
          Try again
        </Button>
      </>
    );
  }
  return (
    <>
      <Reading
        value={isSpraying ? "Spraying" : diffuser.power ? "On" : "Off"}
        detail={
          failure ??
          (busy
            ? "Waiting for the diffuser…"
            : isSpraying
              ? `${formatCountdown(sprayLeftMs)} left`
              : automation.lastTriggeredAt &&
                `Last sprayed by itself ${formatTimeAgo(automation.lastTriggeredAt)}`)
        }
        detailColor={failure ? "err" : undefined}
        trailing={
          canControl && (
            <Switch
              label="Diffuser"
              hideLabel
              checked={diffuser.power === true}
              disabled={disabled}
              onChange={(on) => send(on ? "on" : "off")}
            />
          )
        }
      />
      {canControl && (
        <Button
          icon={isSpraying ? undefined : Droplets}
          loading={busy}
          disabled={disabled}
          onPress={() => send(isSpraying ? "off" : "burst")}
        >
          {isSpraying ? "Stop" : `Spray ${formatSeconds(automation.burstSeconds)}`}
        </Button>
      )}
      {diffuser.oilPercent !== null && (
        <Meter
          label="Oil"
          percent={diffuser.oilPercent}
          {...describeLevel(diffuser.oilPercent, diffuser.isLowOnOil)}
        />
      )}
    </>
  );
}
