export interface HubAlert {
  plugin: string;
  message: string;
  /** Something that cannot wait, such as a power cut. */
  urgent?: boolean;
  /** Only kept in the history. Nobody is told, and the dashboard does not warn about it. */
  quiet?: boolean;
  /** When it happened, if it can happen again before it is resolved. */
  since?: string;
}

/** An alert as one person sees it. */
export interface StatusAlert extends HubAlert {
  /** What to dismiss it by. Only people who are signed in can. */
  id?: string;
}

/** A kind of push that people can turn off. */
export interface PhoneAlert {
  id: string;
  title: string;
  detail: string;
}

/** A snooze that has not run out yet. Without a scope it covers the whole alert. */
export interface ActiveAlertSnooze {
  alertId: string;
  scope?: string;
  snoozedUntil: string;
}

/** One person's choices. */
export interface AlertSettings {
  /** `snoozedUntil` is set while the whole alert is snoozed. */
  alerts: (PhoneAlert & { enabled: boolean; snoozedUntil?: string })[];
  /** Includes the snoozes of single cameras. Left out when there are none. */
  snoozes?: ActiveAlertSnooze[];
}

export type Tone = "ok" | "warn" | "err" | "muted";

export interface StatusPill {
  text: string;
  tone: Tone;
}

export interface PluginStatus {
  id: string;
  error?: string;
  pill?: StatusPill;
  alertsDismissed?: boolean;
  showOnOverview?: boolean;
  showCards?: boolean;
}

export interface HubLink {
  label: string;
  url: string;
}

export type UserRole = "admin" | "member";

export interface AuthUser {
  id: string;
  email?: string;
  name: string;
  role: UserRole;
  groups?: string[];
}

export type SessionKind = "cookie" | "bearer";

export interface AuthSessionSummary {
  id: string;
  kind: SessionKind;
  deviceName?: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export interface AuthMeResponse {
  authenticated: boolean;
  oidcEnabled: boolean;
  user?: AuthUser;
  sessionId?: string;
}

export type PluginAccessLevel = "none" | "read" | "control";

export interface MemberPermissions {
  plugins: Record<string, PluginAccessLevel>;
  showSystemSection: boolean;
  showActivity: boolean;
  allowSpeech: boolean;
  hiddenLinks: string[];
}

export interface AccessRole {
  id: string;
  name: string;
  source: "builtin" | "oidc";
  permissions: MemberPermissions;
}

export interface UserPermissionOverrides {
  plugins?: Record<string, PluginAccessLevel>;
  showSystemSection?: boolean;
  showActivity?: boolean;
  allowSpeech?: boolean;
  hiddenLinks?: string[];
}

export interface PluginSettings {
  showOnOverview: boolean;
  showCards: boolean;
  muteAlerts: boolean;
  muteVoice: boolean;
  muteActivity: boolean;
}

export interface AdminPluginSummary {
  id: string;
  error?: string;
  pill?: StatusPill;
  activeAlerts: number;
  hasAlerts: boolean;
  announces: boolean;
  phoneAlerts: PhoneAlert[];
  settings: PluginSettings;
}

export interface HubCapabilities {
  admin: boolean;
  system: boolean;
  activity: boolean;
  speech: boolean;
  plugins: Record<string, "read" | "control">;
}

export interface AdminUserSummary {
  id: string;
  email?: string;
  name: string;
  role: UserRole;
  groups: string[];
  disabledAt: string | null;
  createdAt: string;
  activeSessionCount: number;
  lastSeenAt: string | null;
}

export interface AdminOverviewResponse {
  /** Legacy default-role permissions kept for older mobile builds. */
  permissions: MemberPermissions;
  roles: AccessRole[];
  userOverrides: Record<string, UserPermissionOverrides>;
  /** The ID of every configured plugin. The settings pages list them in this order. */
  plugins: string[];
  pluginDetails: AdminPluginSummary[];
  links: HubLink[];
  users: AdminUserSummary[];
  oidcIssuer?: string;
  pocketIdSyncEnabled?: boolean;
}

export interface HubStatus {
  title: string;
  userEmail?: string;
  user?: AuthUser;
  capabilities?: HubCapabilities;
  uptimeSeconds: number;
  /** Always off. Apps installed before quiet hours were removed stop working without it. */
  quietHours: { range: string; active: boolean };
  mqttConnected: boolean | null;
  links: HubLink[];
  plugins: PluginStatus[];
  alerts: StatusAlert[];
}

export type NotifyMode = "speak" | "announce";

export interface NotifyRequest {
  mode: NotifyMode;
  message: string;
  urgent?: boolean;
  device?: string;
}

export interface NotifyResponse {
  status: "sent" | "skipped";
}

/** What an installed app can do with a push, as it tells the hub when it registers. */
export type PushCapability = "android-native-fcm" | "actions-v1";

/** What a push's preview image shows, for the plugin to look up again when it is fetched. */
export interface PushPreviewRef {
  eventId?: string;
  camera?: string;
  label?: string;
}

export interface PushPreviewImage {
  body: Uint8Array;
  contentType: "image/jpeg";
}

export interface MobilePushRequest {
  /** The id of one of the plugin's `phoneAlerts`, by which people turn it off. */
  alert: string;
  title: string;
  body: string;
  /** Delivered with high priority. */
  urgent?: boolean;
  /** `url` is the app page that a tap opens. */
  data: { url: string } & Record<string, string>;
  /** Names the image to show with the push. The plugin serves it through `pushPreview`. */
  preview?: PushPreviewRef;
}

export type ActivityCategory = "home" | "security" | "system" | "notify";

export interface ActivityEntry {
  id: string;
  timestamp: string;
  source: string;
  category: ActivityCategory;
  title: string;
  detail?: string;
  tone: Tone;
}

export interface ActivityInput {
  category: ActivityCategory;
  title: string;
  detail?: string;
  tone?: Tone;
  timestamp?: string;
}

export interface NotificationLogEntry {
  id: string;
  mode: NotifyMode;
  device: string;
  message: string;
  urgent: boolean;
  /** `skipped` when the plugin's voice is muted, and in some older entries. */
  status: "sent" | "skipped" | "error";
  reason?: string;
  source: string;
  timestamp: string;
}
