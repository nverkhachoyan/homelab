export interface HubAlert {
  plugin: string;
  message: string;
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
  disabledAt: string | null;
  createdAt: string;
  activeSessionCount: number;
  lastSeenAt: string | null;
}

export interface AdminOverviewResponse {
  permissions: MemberPermissions;
  plugins: string[];
  links: HubLink[];
  users: AdminUserSummary[];
  oidcIssuer?: string;
}

export interface HubStatus {
  title: string;
  userEmail?: string;
  user?: AuthUser;
  capabilities?: HubCapabilities;
  uptimeSeconds: number;
  quietHours: { range: string; active: boolean };
  mqttConnected: boolean | null;
  links: HubLink[];
  plugins: PluginStatus[];
  alerts: HubAlert[];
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
  reason?: string;
}

export interface MobilePushRequest {
  title: string;
  body: string;
  /** Delivered with high priority, even during quiet hours. */
  urgent?: boolean;
  /** `url` is the app page that a tap opens. */
  data: { url: string } & Record<string, string>;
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
  status: "sent" | "skipped" | "error";
  reason?: string;
  source: string;
  timestamp: string;
}
