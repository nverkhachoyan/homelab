import { useState } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button,
  ChipGroup,
  type ChipOption,
  TextField,
  todayYmd,
  useAction,
} from "../../../client/sdk";
import type { TaskPriority } from "../types.js";
import { createTask } from "./api";

type PriorityChoice = TaskPriority | "none";

const PRIORITIES: ChipOption<PriorityChoice>[] = [
  { value: "High", label: "High" },
  { value: "Medium", label: "Medium" },
  { value: "Low", label: "Low" },
  { value: "none", label: "None" },
];

export function AddTask({ onAdded }: { onAdded(): Promise<unknown> }) {
  const { busy, run } = useAction();
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<PriorityChoice>("Medium");
  const trimmed = title.trim();

  const add = () => {
    if (busy || !trimmed) return;
    void run(async () => {
      await createTask({
        title: trimmed,
        priority: priority === "none" ? undefined : priority,
        plannedDay: todayYmd(),
      });
      setTitle("");
      await onAdded();
      return `Added "${trimmed}" to today`;
    }, "Could not add the task");
  };

  return (
    <View style={styles.form}>
      <View style={styles.row}>
        <TextField
          label="New task"
          placeholder="What has to be done today?"
          value={title}
          disabled={busy}
          autoFocus
          returnKeyType="done"
          onChangeText={setTitle}
          onSubmitEditing={add}
          style={styles.input}
        />
        <Button variant="primary" loading={busy} disabled={!trimmed} onPress={add}>
          Add
        </Button>
      </View>
      <ChipGroup<PriorityChoice>
        label="Priority"
        options={PRIORITIES}
        value={priority}
        disabled={busy}
        onChange={setPriority}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1 },
});
