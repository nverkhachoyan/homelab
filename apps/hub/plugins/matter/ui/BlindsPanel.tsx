import { StyleSheet, View } from "react-native";
import { Badge, Button, formatTimeAgo, ListRow, Text, useCanControl } from "../../../client/sdk";
import type { ScheduledBlinds } from "../types.js";
import { PLUGIN_ID } from "./api";
import { LevelControl } from "./LevelControl";
import { SchedulePanel } from "./SchedulePanel";
import { useBlinds } from "./useBlinds";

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
  const { position, isMoving, isStopping, failure, stop } = useBlinds(blinds, onChange);
  const canControl = useCanControl(PLUGIN_ID);
  const { name, online, openPercent, batteryPercent, updatedAt } = blinds;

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
          !online && !position.pending ? (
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
            selected={position.value === 100}
            disabled={!canControl}
            onPress={() => position.want(100)}
          >
            Open
          </Button>
        </View>
        <View style={styles.button}>
          <Button disabled={isStopping || !canControl} onPress={stop}>
            Stop
          </Button>
        </View>
        <View style={styles.button}>
          <Button
            selected={position.value === 0}
            disabled={!canControl}
            onPress={() => position.want(0)}
          >
            Close
          </Button>
        </View>
      </View>
      <LevelControl
        label="Open"
        lessLabel={`Close ${name} a little`}
        moreLabel={`Open ${name} a little`}
        setpoint={position}
        disabled={!canControl}
        format={(value) => `${value}%`}
      />
      {failure && (
        <Text role="alert" color="err" size={12.5}>
          {failure}
        </Text>
      )}
      <SchedulePanel blinds={blinds} onChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12 },
  buttons: { flexDirection: "row", gap: 8 },
  button: { flex: 1 },
});
