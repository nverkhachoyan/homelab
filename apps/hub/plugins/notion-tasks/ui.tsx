import { Calendar, Check, CheckSquare, ExternalLink, Plus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  Badge,
  type BadgeTone,
  Button,
  Card,
  CardSkeleton,
  ChipGroup,
  type ChipOption,
  Icon,
  List,
  metrics,
  type PluginUi,
  pluginApi,
  Text,
  TextField,
  todayYmd,
  useAction,
  useCanControl,
  useOpenLink,
  usePolling,
  useTheme,
} from "../../client/sdk";
import type {
  CreateTaskRequest,
  NotionTask,
  TaskPriority,
  TasksResponse,
  UpdateTaskRequest,
} from "./types.js";

const PLUGIN_ID = "notion-tasks";
const REFRESH_MS = 60_000;

const api = pluginApi(PLUGIN_ID);
const getTasks = () => api.get<TasksResponse>("tasks");
const createTask = (task: CreateTaskRequest) => api.post<NotionTask>("tasks", task);
const completeTask = (id: string) =>
  api.patch<NotionTask>(`tasks/${encodeURIComponent(id)}`, {
    status: "Done",
  } satisfies UpdateTaskRequest);

const PRIORITY_TONES: Record<TaskPriority, BadgeTone> = { High: "err", Medium: "warn", Low: "ok" };

type PriorityChoice = TaskPriority | "none";

const PRIORITIES: ChipOption<PriorityChoice>[] = [
  { value: "High", label: "High" },
  { value: "Medium", label: "Medium" },
  { value: "Low", label: "Low" },
  { value: "none", label: "None" },
];

type TaskFilter = "all" | "due" | "high";

const isDue = ({ dueDate }: NotionTask, today: string) => dueDate !== null && dueDate <= today;

function DateBadge({ tone, text }: { tone: "err" | "accent" | "muted"; text: string }) {
  const { colors } = useTheme();
  return (
    <Badge tone={tone}>
      <Icon icon={Calendar} size={11} color={colors[tone]} />
      {text}
    </Badge>
  );
}

function TaskBadges({ task }: { task: NotionTask }) {
  const { priority, status, dueDate, plannedDay, effort } = task;
  const today = todayYmd();
  return (
    <View style={styles.badges}>
      {priority && <Badge tone={PRIORITY_TONES[priority]}>{priority}</Badge>}
      {status === "In progress" && <Badge tone="accent">In progress</Badge>}
      {dueDate && (
        <DateBadge
          tone={dueDate < today ? "err" : dueDate === today ? "accent" : "muted"}
          text={`Due ${dueDate}`}
        />
      )}
      {plannedDay && plannedDay !== dueDate && (
        <DateBadge tone="muted" text={`Planned ${plannedDay}`} />
      )}
      {effort && <Badge tone="muted">{effort}</Badge>}
    </View>
  );
}

interface TaskRowProps {
  task: NotionTask;
  canControl: boolean;
  onChanged(): Promise<unknown>;
}

function TaskRow({ task, canControl, onChanged }: TaskRowProps) {
  const { colors } = useTheme();
  const { busy, run } = useAction();
  const openLink = useOpenLink();

  const complete = () =>
    void run(async () => {
      await completeTask(task.id);
      await onChanged();
      return `Completed "${task.title}"`;
    }, "Failed updating task");

  return (
    <View style={[styles.task, busy && styles.completing]}>
      <Pressable
        role="button"
        aria-label={`Mark "${task.title}" done`}
        aria-busy={busy}
        aria-disabled={busy || !canControl}
        disabled={busy || !canControl}
        onPress={complete}
        style={styles.checkTarget}
      >
        {({ pressed }) => (
          <View
            style={[
              styles.check,
              {
                borderColor: busy || pressed ? colors.ok : colors.borderStrong,
                backgroundColor: busy ? colors.ok : "transparent",
                opacity: canControl ? 1 : 0.5,
              },
            ]}
          >
            {busy && <Icon icon={Check} size={14} color={colors.bg} />}
          </View>
        )}
      </Pressable>
      <View style={styles.body}>
        <Text weight="500" style={[styles.title, busy && styles.done]}>
          {task.title}
        </Text>
        {task.description && (
          <Text color="muted" size={13}>
            {task.description}
          </Text>
        )}
        <TaskBadges task={task} />
      </View>
      <Pressable
        role="link"
        aria-label={`Open "${task.title}" in Notion`}
        onPress={() => openLink(task.url)}
        style={styles.linkTarget}
      >
        <Icon icon={ExternalLink} size={15} color={colors.muted} />
      </Pressable>
    </View>
  );
}

function AddTaskForm({ onAdded }: { onAdded(): Promise<unknown> }) {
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
      return `Added "${trimmed}" to Daily Focus`;
    }, "Failed adding task");
  };

  return (
    <View style={styles.form}>
      <View style={styles.newTask}>
        <TextField
          label="New task"
          placeholder="Add to today's Daily Focus…"
          value={title}
          disabled={busy}
          returnKeyType="done"
          onChangeText={setTitle}
          onSubmitEditing={add}
          style={styles.input}
        />
        <Button variant="primary" icon={Plus} loading={busy} disabled={!trimmed} onPress={add}>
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

function TaskList({
  tasks,
  canControl,
  onChanged,
}: Omit<TaskRowProps, "task"> & { tasks: NotionTask[] }) {
  const [chosenFilter, setFilter] = useState<TaskFilter>("all");
  const today = todayYmd();
  const matches: Record<TaskFilter, NotionTask[]> = {
    all: tasks,
    due: tasks.filter((task) => isDue(task, today)),
    high: tasks.filter(({ priority }) => priority === "High"),
  };
  const filters: ChipOption<TaskFilter>[] = [
    { value: "all" as const, label: `All (${tasks.length})` },
    { value: "due" as const, label: `Due (${matches.due.length})` },
    { value: "high" as const, label: `High (${matches.high.length})` },
  ].filter(({ value }) => value === "all" || matches[value].length > 0);
  const filter = matches[chosenFilter].length > 0 ? chosenFilter : "all";

  if (tasks.length === 0) {
    return (
      <Text color="muted" size={13}>
        Nothing in Daily Focus right now.
      </Text>
    );
  }
  return (
    <>
      {filters.length > 1 && (
        <ChipGroup<TaskFilter>
          label="Filter tasks"
          options={filters}
          value={filter}
          onChange={setFilter}
        />
      )}
      <List>
        {matches[filter].map((task) => (
          <TaskRow key={task.id} task={task} canControl={canControl} onChanged={onChanged} />
        ))}
      </List>
    </>
  );
}

function DailyFocusCard() {
  const { data, error, refresh } = usePolling(getTasks, REFRESH_MS);
  const canControl = useCanControl(PLUGIN_ID);
  const openLink = useOpenLink();

  return (
    <Card
      icon={CheckSquare}
      title="Daily Focus"
      titleBadge={data?.online && <Badge tone="muted">{data.tasks.length} today</Badge>}
      error={error ?? data?.error}
      action={
        data?.databaseUrl ? (
          <Button
            role="link"
            size="sm"
            icon={ExternalLink}
            onPress={() => openLink(data.databaseUrl)}
          >
            Notion
          </Button>
        ) : null
      }
    >
      {!data && !error && <CardSkeleton rows={3} />}
      {data?.online && (
        <>
          {canControl && <AddTaskForm onAdded={refresh} />}
          <TaskList tasks={data.tasks} canControl={canControl} onChanged={refresh} />
        </>
      )}
    </Card>
  );
}

export default {
  icon: CheckSquare,
  section: "overview",
  cards: [DailyFocusCard],
} satisfies PluginUi;

const CHECK_SIZE = 22;
const CHECK_INSET = (metrics.touchTarget - CHECK_SIZE) / 2;

const styles = StyleSheet.create({
  form: { gap: 10 },
  newTask: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1 },
  task: { flexDirection: "row", alignItems: "flex-start" },
  completing: { opacity: 0.45 },
  checkTarget: {
    width: metrics.touchTarget,
    height: metrics.touchTarget,
    marginLeft: -CHECK_INSET,
    marginVertical: -CHECK_INSET,
    alignItems: "center",
    justifyContent: "center",
  },
  check: {
    width: CHECK_SIZE,
    height: CHECK_SIZE,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderRadius: 6,
  },
  body: { flex: 1, minWidth: 0, gap: 6 },
  title: { lineHeight: CHECK_SIZE },
  done: { textDecorationLine: "line-through" },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  linkTarget: {
    width: metrics.touchTarget,
    height: metrics.touchTarget,
    marginRight: -14,
    marginVertical: -CHECK_INSET,
    alignItems: "center",
    justifyContent: "center",
  },
});
