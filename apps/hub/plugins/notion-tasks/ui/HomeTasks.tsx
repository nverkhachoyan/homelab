import { Check, Plus, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  Button,
  CardSkeleton,
  HomeSurface,
  Icon,
  metrics,
  separatorWidth,
  Text,
  todayYmd,
  useCanControl,
  useChange,
  useIsConnected,
  useOpenLink,
  usePolling,
  useTheme,
} from "../../../client/sdk";
import type { NotionTask } from "../types.js";
import { AddTask } from "./AddTask";
import { completeTask, getTasks, PLUGIN_ID } from "./api";
import { describeTask } from "./describe";

const REFRESH_MS = 60_000;
const VISIBLE = 5;

interface TaskRowProps {
  task: NotionTask;
  disabled: boolean;
  onDone(): Promise<unknown>;
}

function TaskRow({ task, disabled, onDone }: TaskRowProps) {
  const { colors } = useTheme();
  const { busy, failure, run } = useChange();
  const openLink = useOpenLink();
  const { text, isLate } = describeTask(task, todayYmd());
  const detail = failure ?? text;

  const complete = () =>
    run(async () => {
      await completeTask(task.id);
      await onDone();
    }, "Could not mark it as done");

  return (
    <View style={[styles.task, { borderColor: colors.border }]}>
      <Pressable
        role="checkbox"
        aria-label={`Mark "${task.title}" as done`}
        aria-checked={busy}
        aria-busy={busy}
        disabled={disabled || busy}
        onPress={complete}
        style={styles.checkTarget}
      >
        <View
          style={[
            styles.check,
            {
              borderColor: busy ? colors.ok : colors.muted,
              backgroundColor: busy ? colors.ok : "transparent",
              opacity: disabled ? 0.5 : 1,
            },
          ]}
        >
          {busy && <Icon icon={Check} size={13} color={colors.surface} />}
        </View>
      </Pressable>
      <Pressable
        role="link"
        accessibilityHint="Opens it in Notion"
        onPress={() => openLink(task.url)}
        style={styles.body}
      >
        <Text size={13.5} numberOfLines={2} style={busy && styles.done}>
          {task.title}
        </Text>
        {detail !== "" && (
          <Text color={failure || isLate ? "err" : "muted"} size={12.5}>
            {detail}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

export function HomeTasks() {
  const { data, error, refresh } = usePolling(getTasks, REFRESH_MS);
  const canControl = useCanControl(PLUGIN_ID);
  const isConnected = useIsConnected();
  const openLink = useOpenLink();
  const [isAdding, setIsAdding] = useState(false);
  const tasks = data?.tasks ?? [];
  const problem = data ? !data.online && "Can't reach Notion" : error && "Not known";

  return (
    <HomeSurface>
      <View style={styles.head}>
        <Text role="heading" aria-level={2} weight="600">
          Today's tasks
        </Text>
        {canControl && data?.online && (
          <Button
            variant="ghost"
            size="sm"
            icon={isAdding ? X : Plus}
            label={isAdding ? "Close" : "Add a task"}
            disabled={!isConnected}
            onPress={() => setIsAdding(!isAdding)}
          />
        )}
      </View>
      {isAdding && <AddTask onAdded={refresh} />}
      {!data && !error && <CardSkeleton rows={3} />}
      {problem && (
        <Text color="muted" size={13}>
          {problem}
        </Text>
      )}
      {data?.online && tasks.length === 0 && (
        <Text color="muted" size={13}>
          Nothing left for today.
        </Text>
      )}
      {tasks.length > 0 && (
        <View>
          {tasks.slice(0, VISIBLE).map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              disabled={!canControl || !isConnected}
              onDone={refresh}
            />
          ))}
        </View>
      )}
      {data && tasks.length > VISIBLE && (
        <Button variant="ghost" role="link" onPress={() => openLink(data.databaseUrl)}>
          {`${tasks.length - VISIBLE} more in Notion`}
        </Button>
      )}
    </HomeSurface>
  );
}

const CHECK_SIZE = 22;

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 32,
  },
  task: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    borderTopWidth: separatorWidth,
  },
  checkTarget: {
    width: metrics.touchTarget,
    height: metrics.touchTarget,
    marginLeft: (CHECK_SIZE - metrics.touchTarget) / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  check: {
    width: CHECK_SIZE,
    height: CHECK_SIZE,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderRadius: CHECK_SIZE / 2,
  },
  body: { flex: 1, minWidth: 0, gap: 1, paddingVertical: 8 },
  done: { textDecorationLine: "line-through", opacity: 0.5 },
});
