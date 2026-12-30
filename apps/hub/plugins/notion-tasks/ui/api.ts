import { pluginApi } from "../../../client/sdk";
import type { CreateTaskRequest, NotionTask, TasksResponse, UpdateTaskRequest } from "../types.js";

export const PLUGIN_ID = "notion-tasks";
const api = pluginApi(PLUGIN_ID);

export const getTasks = () => api.get<TasksResponse>("tasks");
export const createTask = (task: CreateTaskRequest) => api.post<NotionTask>("tasks", task);
export const completeTask = (id: string) =>
  api.patch<NotionTask>(`tasks/${encodeURIComponent(id)}`, {
    status: "Done",
  } satisfies UpdateTaskRequest);
