import { definePlugin, readBody, upstream, z } from "../../server/sdk.js";
import { createTaskTools } from "./mcp-tools.js";
import { NotionTasks } from "./tasks.js";

const priority = z.enum(["High", "Medium", "Low"]);
const status = z.enum(["Not started", "In progress", "Done"]);

const createSchema = z.object({
  title: z.string().trim().min(1),
  priority: priority.optional(),
  dueDate: z.string().optional(),
  plannedDay: z.string().optional(),
  description: z.string().optional(),
});

const updateSchema = z
  .object({ status: status.optional(), priority: priority.nullable().optional() })
  .refine((update) => update.status !== undefined || update.priority !== undefined, {
    message: "status or priority is required",
  });

export default definePlugin({
  settings: z.strictObject({ token: z.string(), databaseId: z.string() }),

  setup({ settings }) {
    const tasks = new NotionTasks(settings);

    return {
      routes(app) {
        app.get("/tasks", async (c) =>
          c.json(await upstream(() => tasks.listTasks({ view: "daily" }))),
        );
        app.post("/tasks", async (c) => {
          const body = await readBody(c, createSchema);
          return c.json(await upstream(() => tasks.createTask(body)), 201);
        });
        app.patch("/tasks/:id", async (c) => {
          const body = await readBody(c, updateSchema);
          return c.json(await upstream(() => tasks.updateTask(c.req.param("id"), body)));
        });
      },
      tools: createTaskTools(tasks),
    };
  },
});
