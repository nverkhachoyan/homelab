import type {
  AccessRole,
  ActivityEntry,
  AdminOverviewResponse,
  AlertSettings,
  AuthMeResponse,
  AuthSessionSummary,
  AuthUser,
  HubStatus,
  MemberPermissions,
  NotificationLogEntry,
  NotifyRequest,
  NotifyResponse,
  PluginAccessLevel,
  PluginSettings,
  PushCapability,
  UserPermissionOverrides,
} from "../server/types.js";
import { getConnection } from "./auth/session";
import { type ActivityQuery, activityPath } from "./lib/activity";
import { authHeaders, type RequestOptions, sendRequest } from "./lib/http";

export { ApiError } from "./lib/http";

const SIGN_OUT_TIMEOUT_MS = 8_000;
const EXCHANGE_TIMEOUT_MS = 15_000;
const PUSH_TOKEN_TIMEOUT_MS = 5_000;

function request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
  return sendRequest<T>(getConnection(), method, path, options);
}

export interface ExchangeResponse {
  token: string;
  sessionId: string;
  expiresAt: string;
  user: AuthUser;
}

export const authApi = {
  getMe: () => request<AuthMeResponse>("GET", "/api/auth/me"),
  exchange: (code: string, deviceName?: string, codeVerifier?: string) =>
    request<ExchangeResponse>("POST", "/api/auth/exchange", {
      body: {
        code,
        deviceName: deviceName || undefined,
        codeVerifier: codeVerifier || undefined,
      },
      timeoutMs: EXCHANGE_TIMEOUT_MS,
    }),
  logout: () =>
    request<{ ok: boolean }>("POST", "/api/auth/logout", { timeoutMs: SIGN_OUT_TIMEOUT_MS }),
  listSessions: () => request<{ sessions: AuthSessionSummary[] }>("GET", "/api/auth/sessions"),
  revokeSession: (id: string) =>
    request<{ ok: boolean }>("DELETE", `/api/auth/sessions/${encodeURIComponent(id)}`),
};

export const adminApi = {
  getOverview: () => request<AdminOverviewResponse>("GET", "/api/admin/overview"),
  updateRole: (roleId: string, permissions: MemberPermissions) =>
    request<{ role: AccessRole; roles: AccessRole[] }>(
      "PUT",
      `/api/admin/roles/${encodeURIComponent(roleId)}`,
      { body: permissions },
    ),
  deleteRole: (roleId: string) =>
    request<{ ok: boolean; roles: AccessRole[] }>(
      "DELETE",
      `/api/admin/roles/${encodeURIComponent(roleId)}`,
    ),
  syncGroups: () => request<AdminOverviewResponse>("POST", "/api/admin/sync-groups"),
  updatePluginSettings: (pluginId: string, patch: Partial<PluginSettings>) =>
    request<{ settings: PluginSettings }>(
      "PATCH",
      `/api/admin/plugins/${encodeURIComponent(pluginId)}/settings`,
      { body: patch },
    ),
  updatePluginAccess: (
    pluginId: string,
    update: {
      roles?: Record<string, PluginAccessLevel>;
      users?: Record<string, PluginAccessLevel | null>;
    },
  ) =>
    request<{
      roles: AccessRole[];
      userOverrides: Record<string, UserPermissionOverrides>;
      permissions: MemberPermissions;
    }>("PATCH", `/api/admin/plugins/${encodeURIComponent(pluginId)}/access`, {
      body: update,
    }),
  updateUserOverrides: (userId: string, overrides: UserPermissionOverrides | null) =>
    request<{
      overrides: UserPermissionOverrides | null;
      userOverrides: Record<string, UserPermissionOverrides>;
    }>("PUT", `/api/admin/users/${encodeURIComponent(userId)}/overrides`, {
      body: { overrides },
    }),
  setUserDisabled: (id: string, disabled: boolean) =>
    request<{ ok: boolean }>("PATCH", `/api/admin/users/${encodeURIComponent(id)}`, {
      body: { disabled },
    }),
  revokeUserSessions: (id: string) =>
    request<{ ok: boolean; revoked: number }>(
      "DELETE",
      `/api/admin/users/${encodeURIComponent(id)}/sessions`,
    ),
};

export const alertsApi = {
  getSettings: () => request<AlertSettings>("GET", "/api/alert-settings"),
  updateSettings: (choices: Record<string, boolean>) =>
    request<AlertSettings>("PATCH", "/api/alert-settings", { body: choices }),
  dismiss: (id: string) =>
    request<{ ok: boolean }>("POST", "/api/alerts/dismiss", { body: { id } }),
  /** Keeps the pushes of one alert, or of one scope of it such as a camera, away for a while. */
  snooze: (alertId: string, options: { durationMinutes?: number; scope?: string } = {}) =>
    request<{ ok: boolean; alertId: string; scope: string; snoozedUntil: string }>(
      "POST",
      "/api/alerts/snooze",
      { body: { alertId, ...options } },
    ),
  unsnooze: (alertId: string, scope?: string) =>
    request<{ ok: boolean }>("DELETE", "/api/alerts/snooze", {
      body: { alertId, ...(scope ? { scope } : {}) },
    }),
};

export const devicesApi = {
  registerPushToken: (
    token: string,
    platform: "ios" | "android",
    deviceName?: string,
    capabilities?: PushCapability[],
  ) =>
    request<{ ok: boolean; snapshotToken?: string }>("POST", "/api/devices/push-token", {
      body: { token, platform, deviceName: deviceName || undefined, capabilities },
      timeoutMs: PUSH_TOKEN_TIMEOUT_MS,
    }),
  unregisterPushToken: (token: string) =>
    request<{ ok: boolean }>("DELETE", "/api/devices/push-token", {
      body: { token },
      timeoutMs: PUSH_TOKEN_TIMEOUT_MS,
    }),
};

export const hubApi = {
  getStatus: () => request<HubStatus>("GET", "/api/status"),
  getNotifications: () =>
    request<{ notifications: NotificationLogEntry[] }>("GET", "/api/notifications"),
  getActivity: (query?: ActivityQuery) =>
    request<{ events: ActivityEntry[] }>("GET", activityPath(query)),
  notify: ({ mode, ...body }: NotifyRequest) =>
    request<NotifyResponse>("POST", `/${mode}`, { body }),
};

export function pluginApi(id: string) {
  const route = (path: string) => `/api/plugins/${id}/${path}`;
  return {
    url: (path: string) => `${getConnection().baseUrl}${route(path)}`,
    /** For images and videos, which the platform loads by itself. Empty on web, which has cookies. */
    headers: () => authHeaders(getConnection()),
    get: <T>(path: string) => request<T>("GET", route(path)),
    post: <T>(path: string, body?: unknown) => request<T>("POST", route(path), { body }),
    patch: <T>(path: string, body?: unknown) => request<T>("PATCH", route(path), { body }),
    delete: <T>(path: string) => request<T>("DELETE", route(path)),
  };
}
