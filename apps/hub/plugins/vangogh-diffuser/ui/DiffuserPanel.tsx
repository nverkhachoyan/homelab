import { Droplets, TriangleAlert } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import {
  Button,
  formatCountdown,
  formatSeconds,
  formatTimeAgo,
  formatWhen,
  Icon,
  Meter,
  type MeterTone,
  Reading,
  SegmentedControl,
  type SegmentedOption,
  Text,
  useTheme,
} from "../../../client/sdk";
import type { DiffuserOverview } from "../types.js";
import { formatClock } from "./describe";
import type { DiffuserControl, ScentUiMode } from "./useDiffuser";

const NEARLY_EMPTY_PERCENT = 5;

const MODES: readonly SegmentedOption<ScentUiMode>[] = [
  { value: "off", label: "Off" },
  { value: "auto", label: "Auto" },
  { value: "on", label: "On" },
];

function describeLevel(percent: number, isLow: boolean): { detail?: string; tone?: MeterTone } {
  if (percent <= NEARLY_EMPTY_PERCENT) return { detail: "Nearly empty", tone: "err" };
  return isLow ? { detail: "Running low", tone: "warn" } : {};
}

interface DiffuserPanelProps {
  control: DiffuserControl;
  data: DiffuserOverview;
}

export function DiffuserPanel({ control, data }: DiffuserPanelProps) {
  const { colors } = useTheme();
  const { mode, isReachable, sprayLeftMs, canControl, isConnected, busy, failure, send } = control;
  const { diffuser, automation, warnings } = data;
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

  const value = isSpraying ? "Spraying" : mode === "on" ? "On" : mode === "auto" ? "Auto" : "Off";

  const idleDetail = () => {
    if (mode === "on") return "Running continuously";
    if (mode === "auto") {
      const parts = [
        automation.activeHoursEnabled
          ? `With heat & AC, ${formatClock(automation.activeHoursStart)}–${formatClock(automation.activeHoursEnd)}`
          : "Sprays with heat & AC",
      ];
      if (automation.lastTriggeredAt) {
        parts.push(`last sprayed ${formatTimeAgo(automation.lastTriggeredAt)}`);
      }
      return parts.join(" · ");
    }
    return automation.lastTriggeredAt
      ? `Paused · last sprayed ${formatTimeAgo(automation.lastTriggeredAt)}`
      : "Paused";
  };

  return (
    <>
      <Reading
        value={value}
        detail={
          failure ??
          (busy
            ? "Waiting for the diffuser…"
            : isSpraying
              ? `${formatCountdown(sprayLeftMs)} left`
              : idleDetail())
        }
        detailColor={failure ? "err" : undefined}
      />
      {canControl && (
        <SegmentedControl
          label="Scent mode"
          options={MODES}
          value={mode}
          disabled={disabled}
          onChange={control.setMode}
        />
      )}
      {warnings.length > 0 && (
        <View
          style={[styles.warning, { backgroundColor: colors.warnSoft, borderColor: colors.warn }]}
        >
          <View style={styles.warningHeader}>
            <Icon icon={TriangleAlert} size={15} color={colors.warn} />
            <Text size={12.5} weight="600" color="warn" style={styles.warningText}>
              {warnings.join(" ")}
            </Text>
          </View>
          {canControl && (
            <Button
              size="sm"
              loading={busy}
              disabled={disabled}
              onPress={() =>
                control.configure({
                  deviceMode: "24h",
                  grade: 20,
                  fan: true,
                  syncClock: true,
                })
              }
            >
              Fix for Auto
            </Button>
          )}
        </View>
      )}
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

const styles = StyleSheet.create({
  warning: {
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  warningHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  warningText: {
    flex: 1,
  },
});
