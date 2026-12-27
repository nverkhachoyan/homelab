import type {
  ActivityEntry,
  HubStatus,
  NotificationLogEntry,
  NotifyRequest,
  NotifyResponse,
} from "../server/types.js";

const GET_TIMEOUT_MS = 15_000;

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: method === "GET" ? AbortSignal.timeout(GET_TIMEOUT_MS) : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status})`);
  return data;
}

export const hubApi = {
  getStatus: () => request<HubStatus>("GET", "/api/status"),
  getNotifications: () =>
    request<{ notifications: NotificationLogEntry[] }>("GET", "/api/notifications"),
  getActivity: () => request<{ events: ActivityEntry[] }>("GET", "/api/activity?limit=100"),
  notify: ({ mode, ...body }: NotifyRequest) => request<NotifyResponse>("POST", `/${mode}`, body),
};

export function pluginApi(id: string) {
  const url = (path: string) => `/api/plugins/${id}/${path}`;
  return {
    url,
    get: <T>(path: string) => request<T>("GET", url(path)),
    post: <T>(path: string, body?: unknown) => request<T>("POST", url(path), body),
    patch: <T>(path: string, body?: unknown) => request<T>("PATCH", url(path), body),
  };
}
