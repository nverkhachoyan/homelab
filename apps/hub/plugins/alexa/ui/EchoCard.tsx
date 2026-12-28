import { Megaphone, Send, Volume2 } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Badge,
  type BadgeTone,
  Button,
  Card,
  CardSkeleton,
  ChipGroup,
  formatTimeAgo,
  hubApi,
  List,
  ListRow,
  type NotificationLogEntry,
  type NotifyMode,
  SegmentedControl,
  type SegmentedOption,
  Subsection,
  Switch,
  Text,
  TextField,
  useAction,
  useHub,
  usePolling,
} from "../../../client/sdk";
import type { AlexaOverview } from "../types.js";
import { getOverview } from "./api";

const REFRESH_MS = 60_000;
const VISIBLE_ENTRIES = 6;

const STATUS_TONES: Record<NotificationLogEntry["status"], BadgeTone> = {
  sent: "ok",
  skipped: "warn",
  error: "err",
};

const MODES: SegmentedOption<NotifyMode>[] = [
  { value: "speak", label: "Speak", icon: Volume2 },
  { value: "announce", label: "Announce", icon: Megaphone },
];

function listDevices({ devices, defaultDevice }: AlexaOverview) {
  const options = devices.map(({ name, online }) => ({
    value: name,
    label: online ? name : `${name} (offline)`,
  }));
  if (defaultDevice && !devices.some(({ name }) => name === defaultDevice)) {
    options.unshift({ value: defaultDevice, label: defaultDevice });
  }
  return options;
}

interface SpeechFormProps {
  overview: AlexaOverview | null;
  onSent(): void;
}

function SpeechForm({ overview, onSent }: SpeechFormProps) {
  const { quietHours } = useHub();
  const { busy, run } = useAction();
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<NotifyMode>("speak");
  const [chosenDevice, setChosenDevice] = useState("");
  const [urgent, setUrgent] = useState(false);

  const options = overview ? listDevices(overview) : [];
  const device = chosenDevice || (overview?.defaultDevice ?? "");
  const text = message.trim();

  const send = () => {
    if (busy || !text) return;
    void run(async () => {
      try {
        const result = await hubApi.notify({
          mode,
          message: text,
          urgent,
          device: device || undefined,
        });
        if (result.status === "skipped") {
          throw new Error(result.reason ?? "Skipped (quiet hours)");
        }
        setMessage("");
        return `${mode === "announce" ? "Announced" : "Spoken"} on ${device || "Echo"}`;
      } finally {
        onSent();
      }
    }, "Failed to send");
  };

  return (
    <View style={styles.form}>
      <SegmentedControl<NotifyMode>
        label="Speech mode"
        options={MODES}
        value={mode}
        onChange={setMode}
      />
      {options.length > 1 && (
        <ChipGroup<string>
          label="Echo device"
          options={options}
          value={device}
          onChange={setChosenDevice}
        />
      )}
      <View style={styles.message}>
        <TextField
          label="Message"
          placeholder="Say something on your Echo…"
          value={message}
          disabled={busy}
          returnKeyType="send"
          onChangeText={setMessage}
          onSubmitEditing={send}
          style={styles.input}
        />
        <Button variant="primary" icon={Send} loading={busy} disabled={!text} onPress={send}>
          Send
        </Button>
      </View>
      <Switch
        label={`Override quiet hours (${quietHours.range || "off"})`}
        checked={urgent}
        onChange={setUrgent}
      />
    </View>
  );
}

function SpeechLog({ entries }: { entries: NotificationLogEntry[] }) {
  if (entries.length === 0) {
    return (
      <Text color="muted" size={13}>
        No announcements sent yet.
      </Text>
    );
  }
  return (
    <List>
      {entries.slice(0, VISIBLE_ENTRIES).map((entry) => (
        <ListRow
          key={entry.id}
          title={entry.message}
          detail={`${entry.source} · ${entry.mode} · ${formatTimeAgo(entry.timestamp)}`}
          trailing={<Badge tone={STATUS_TONES[entry.status]}>{entry.status}</Badge>}
        />
      ))}
    </List>
  );
}

export function EchoCard() {
  const { capabilities } = useHub();
  const alexa = usePolling(getOverview, REFRESH_MS);
  const log = usePolling(hubApi.getNotifications, REFRESH_MS, { topic: "notifications" });
  const entries = log.data?.notifications ?? [];
  const onlineCount = alexa.data?.devices.filter(({ online }) => online).length;

  return (
    <Card
      icon={Volume2}
      title="Echo"
      error={alexa.error ?? log.error}
      action={onlineCount !== undefined && <Badge tone="muted">{onlineCount} online</Badge>}
    >
      {capabilities?.speech !== false ? (
        <SpeechForm overview={alexa.data} onSent={() => void log.refresh()} />
      ) : (
        <Text color="muted" size={13}>
          View only. Your account cannot send speech.
        </Text>
      )}
      <Subsection label={`Recent speech (${entries.length})`}>
        {log.data ? <SpeechLog entries={entries} /> : !log.error && <CardSkeleton rows={2} />}
      </Subsection>
    </Card>
  );
}

const styles = StyleSheet.create({
  form: { gap: 12 },
  message: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1 },
});
