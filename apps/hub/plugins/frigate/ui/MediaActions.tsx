import { Download, Share } from "lucide-react-native";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, haptics, Text } from "../../../client/sdk";
import { canShare, FileProblem, type MediaFile, saveFile, shareFile } from "./files";

interface MediaActionsProps {
  /** Null while there is nothing to save yet. */
  file: MediaFile | null;
  what: "clip" | "picture" | "video";
}

/** Says how it went right here, as toasts would be hidden behind the sheet. */
export function MediaActions({ file, what }: MediaActionsProps) {
  const [running, setRunning] = useState<"save" | "share" | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    canShare().then(setSharing, () => {});
  }, []);

  const run = async (action: "save" | "share") => {
    if (!file) return;
    setRunning(action);
    setOutcome(null);
    try {
      if (action === "save") {
        setOutcome({ text: await saveFile(file), ok: true });
        haptics.success();
      } else {
        await shareFile(file);
      }
    } catch (err) {
      haptics.error();
      const text =
        err instanceof FileProblem ? err.message : `The ${what} could not be loaded. Try again.`;
      setOutcome({ text, ok: false });
    } finally {
      setRunning(null);
    }
  };

  return (
    <View style={styles.actions}>
      <View style={styles.row}>
        <View style={styles.button}>
          <Button
            variant={what === "video" ? "primary" : undefined}
            icon={Download}
            loading={running === "save"}
            disabled={!file || running !== null}
            onPress={() => run("save")}
          >
            {`Save ${what}`}
          </Button>
        </View>
        {sharing && (
          <View style={styles.button}>
            <Button
              icon={Share}
              loading={running === "share"}
              disabled={!file || running !== null}
              onPress={() => run("share")}
            >
              {`Share ${what}`}
            </Button>
          </View>
        )}
      </View>
      {outcome && (
        <Text
          role={outcome.ok ? "status" : "alert"}
          size={12.5}
          color={outcome.ok ? "ok" : "err"}
          style={styles.outcome}
        >
          {outcome.text}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: 8 },
  row: { flexDirection: "row", gap: 10 },
  button: { flex: 1 },
  outcome: { textAlign: "center" },
});
