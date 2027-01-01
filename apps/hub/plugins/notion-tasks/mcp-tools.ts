import { defineTool, type McpTool, z } from "../../server/sdk.js";
import type { NotionTasks } from "./tasks.js";

const prioritySchema = z.enum(["High", "Medium", "Low"]);
const optionalText = () =>
  z
    .string()
    .trim()
    .transform((value) => value || undefined)
    .optional();

export function createTaskTools(notionTasks: NotionTasks): McpTool[] {
  return [
    defineTool({
      name: "list_tasks",
      description: "List open tasks from the user's Notion Tasks database.",
      access: "read",
      inputSchema: z.strictObject({
        includeDone: z.boolean().default(false).describe("Include completed tasks."),
      }),
      async run({ includeDone }) {
        const result = await notionTasks.listTasks({ view: "all", includeDone });
        if (!result.online) throw new Error(result.error || "Notion unavailable");
        return JSON.stringify(result.tasks);
      },
    }),
    defineTool({
      name: "add_task",
      description:
        "Add a new task to the user's Notion Tasks database. Use priority 'High' for urgent items.",
      access: "control",
      inputSchema: z.strictObject({
        title: z.string().trim().min(1).describe("Short task title."),
        priority: prioritySchema.optional().describe("Optional task priority."),
        dueDate: optionalText().describe("Optional due date (YYYY-MM-DD)."),
        description: optionalText().describe("Optional extra details."),
      }),
      async run({ title, priority, dueDate, description }) {
        const task = await notionTasks.createTask({ title, priority, dueDate, description });
        return JSON.stringify(task);
      },
    }),
    defineTool({
      name: "complete_task",
      description: "Mark a Notion task as Done by its page ID.",
      access: "control",
      inputSchema: z.strictObject({
        id: z.string().trim().min(1).describe("Notion page ID from list_tasks."),
      }),
      async run({ id }) {
        const task = await notionTasks.updateTask(id, { status: "Done" });
        return JSON.stringify(task);
      },
    }),
  ];
}
