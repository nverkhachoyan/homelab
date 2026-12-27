import type {
  ActivityEntry,
  AuthMeResponse,
  AuthSessionSummary,
  HubStatus,
  NotificationLogEntry,
  NotifyRequest,
  NotifyResponse,
} from "../server/types.js";

const GET_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: method === "GET" ? AbortSignal.timeout(GET_TIMEOUT_MS) : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(data.error || `Request failed (HTTP ${response.status})`, response.status);
  }
  return data;
}

export const authApi = {
  getMe: () => request<AuthMeResponse>("GET", "/api/auth/me"),
  logout: () => request<{ ok: boolean }>("POST", "/api/auth/logout"),
  listSessions: () => request<{ sessions: AuthSessionSummary[] }>("GET", "/api/auth/sessions"),
  revokeSession: (id: string) =>
    request<{ ok: boolean }>("DELETE", `/api/auth/sessions/${encodeURIComponent(id)}`),
};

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
    delete: <T>(path: string) => request<T>("DELETE", url(path)),
  };
}
