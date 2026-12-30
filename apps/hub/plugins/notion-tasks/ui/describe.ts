import type { NotionTask } from "../types.js";

/** Only what makes a task stand out today. The rest is in Notion. */
export function describeTask(
  { dueDate, priority, status }: Pick<NotionTask, "dueDate" | "priority" | "status">,
  today: string,
): { text: string; isLate: boolean } {
  const isLate = dueDate !== null && dueDate < today;
  const parts = [
    isLate ? "Overdue" : dueDate === today && "Due today",
    priority === "High" && "Important",
    status === "In progress" && "Started",
  ].filter(Boolean);
  return { text: parts.join(", "), isLate };
}
