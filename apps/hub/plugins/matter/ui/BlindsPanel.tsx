import { StyleSheet, View } from "react-native";
import {
  Badge,
  Button,
  formatTimeAgo,
  ListRow,
  useAction,
  useCanControl,
} from "../../../client/sdk";
import type { BlindsCommand, ScheduledBlinds } from "../types.js";
import { controlBlinds, PLUGIN_ID } from "./api";
import { SchedulePanel } from "./SchedulePanel";
import { Slider } from "./Slider";

function describePosition(openPercent: number | null): string {
  if (openPercent === null) return "Position unknown";
  if (openPercent === 0) return "Closed";
  if (openPercent === 100) return "Open";
  return `${openPercent}% open`;
}

interface BlindsPanelProps {
  blinds: ScheduledBlinds;
  onChange(blinds: ScheduledBlinds): void;
}

export function BlindsPanel({ blinds, onChange }: BlindsPanelProps) {
  const move = useAction();
  const stop = useAction();
  const canControl = useCanControl(PLUGIN_ID);
  const { name, online, openPercent, batteryPercent, updatedAt } = blinds;
  const isMoving = blinds.moving || move.busy;
  const moveDisabled = move.busy || !canControl;

  const send = async (command: BlindsCommand) => onChange(await controlBlinds(blinds.id, command));
  const moveTo = (command: BlindsCommand) =>
    move.run(() => send(command), `Could not move ${name}`);

  const details = [
    batteryPercent !== null && `Battery ${batteryPercent}%`,
    updatedAt && `checked ${formatTimeAgo(updatedAt)}`,
    !canControl && "View only",
  ];

  return (
    <View style={styles.panel}>
      <ListRow
        title={name}
        detail={details.filter(Boolean).join(" · ")}
        trailing={
          !online && !move.busy ? (
            <Badge tone="muted">Not answering</Badge>
          ) : (
            <Badge tone={isMoving ? "accent" : "muted"}>
              {isMoving ? "Moving" : describePosition(openPercent)}
            </Badge>
          )
        }
      />
      <View style={styles.buttons}>
        <View style={styles.button}>
          <Button
            selected={!isMoving && openPercent === 100}
            disabled={moveDisabled}
            onPress={() => void moveTo({ action: "open" })}
          >
            Open
          </Button>
        </View>
        <View style={styles.button}>
          <Button
            disabled={stop.busy || !canControl}
            onPress={() => void stop.run(() => send({ action: "stop" }), `Could not stop ${name}`)}
          >
            Stop
          </Button>
        </View>
        <View style={styles.button}>
          <Button
            selected={!isMoving && openPercent === 0}
            disabled={moveDisabled}
            onPress={() => void moveTo({ action: "close" })}
          >
            Close
          </Button>
        </View>
      </View>
      <Slider
        label="Open"
        min={0}
        max={100}
        value={openPercent}
        disabled={moveDisabled}
        format={(value) => (value === null ? "—" : `${value}%`)}
        onCommit={(value) => moveTo({ action: "position", openPercent: value })}
      />
      <SchedulePanel blinds={blinds} onChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12 },
  buttons: { flexDirection: "row", gap: 8 },
  button: { flex: 1 },
});
