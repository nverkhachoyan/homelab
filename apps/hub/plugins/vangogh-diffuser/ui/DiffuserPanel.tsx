import { Droplets, RefreshCw } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import {
  Badge,
  Button,
  formatCountdown,
  formatSeconds,
  Meter,
  type MeterTone,
  type Polled,
  Switch,
  Text,
  useAction,
  useCanControl,
  useNow,
} from "../../../client/sdk";
import type { DiffuserAction, DiffuserOverview, DiffuserStatus } from "../types.js";
import { PLUGIN_ID, sendCommand } from "./api";

const CONFIRM_POLL_MS = 2_000;
const CONFIRM_TIMEOUT_MS = 150_000;
const NEARLY_EMPTY_PERCENT = 5;

interface DiffuserPanelProps {
  polled: Polled<DiffuserOverview>;
  data: DiffuserOverview;
}

function describeDiffuser(diffuser: DiffuserStatus): string {
  if (!diffuser.bridgeOnline) return "BLE bridge offline";
  if (!diffuser.online) return diffuser.error ?? "Diffuser unreachable";
  const parts = [diffuser.power ? "On" : "Off"];
  if (diffuser.bridgeHost) parts.push(`via ${diffuser.bridgeHost}`);
  return parts.join(" · ");
}

function describeOil(percent: number, isLow: boolean): { detail?: string; tone?: MeterTone } {
  if (percent <= NEARLY_EMPTY_PERCENT) return { detail: "Nearly empty", tone: "err" };
  return isLow ? { detail: "Running low", tone: "warn" } : {};
}

async function waitForConfirmation(id: string, polled: Polled<DiffuserOverview>): Promise<void> {
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_POLL_MS));
    const result = (await polled.refresh())?.diffuser.lastCommand;
    if (result?.id !== id) continue;
    if (!result.ok) throw new Error(result.error ?? "The diffuser command failed");
    return;
  }
  throw new Error("The diffuser did not confirm the command");
}

export function DiffuserPanel({ polled, data }: DiffuserPanelProps) {
  const { diffuser, automation } = data;
  const { busy, run } = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const burstEndsAt =
    diffuser.bridgeOnline && diffuser.burstActive && diffuser.burstEndsAt
      ? Date.parse(diffuser.burstEndsAt)
      : null;
  const now = useNow(burstEndsAt !== null);
  const disabled = busy || !diffuser.bridgeOnline || !canControl;
  const description = busy ? "Sending…" : describeDiffuser(diffuser);

  const send = (action: DiffuserAction, successText: string) =>
    void run(async () => {
      const durationSeconds = action === "burst" ? automation.burstSeconds : undefined;
      const { id } = await sendCommand({ action, durationSeconds });
      await waitForConfirmation(id, polled);
      return successText;
    }, "Diffuser command failed");

  return (
    <>
      <View style={styles.row}>
        <View style={styles.info}>
          <View style={styles.name}>
            <Text weight="500">{diffuser.name}</Text>
            {burstEndsAt !== null && (
              <Badge tone="ok">Burst {formatCountdown(burstEndsAt - now)}</Badge>
            )}
          </View>
          <Text color="muted" size={12.5}>
            {canControl ? description : `${description} · View only`}
          </Text>
        </View>
        <View style={styles.actions}>
          <Button
            icon={RefreshCw}
            label="Refresh diffuser status"
            spinning={busy}
            disabled={disabled}
            onPress={() => send("refresh", "Diffuser status updated")}
          />
          <Button
            icon={Droplets}
            disabled={disabled}
            onPress={() =>
              send("burst", `Started a ${formatSeconds(automation.burstSeconds)} scent burst`)
            }
          >
            Burst
          </Button>
          <Switch
            label={`${diffuser.name} power`}
            hideLabel
            checked={diffuser.power === true}
            disabled={disabled}
            onChange={(on) => send(on ? "on" : "off", `Diffuser turned ${on ? "on" : "off"}`)}
          />
        </View>
      </View>
      {diffuser.oilPercent !== null && (
        <Meter
          label="Oil"
          percent={diffuser.oilPercent}
          {...describeOil(diffuser.oilPercent, diffuser.isLowOnOil)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  info: { flexGrow: 1, flexShrink: 1, flexBasis: 130, gap: 2 },
  name: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
});
