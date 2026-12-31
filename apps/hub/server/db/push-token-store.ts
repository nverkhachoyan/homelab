import type { UserRole } from "../types.js";
import type { AuthStore } from "./auth-store.js";
import type { SqlExecutor } from "./client.js";

export type PushPlatform = "ios" | "android";

export interface UpsertPushTokenInput {
  token: string;
  userId: string;
  sessionId: string;
  platform: PushPlatform;
  deviceName?: string;
}

export interface PushRecipient {
  token: string;
  userId: string;
  role: UserRole;
  groups?: string[];
  platform: PushPlatform;
}

export interface PushTokenStore {
  upsertToken(input: UpsertPushTokenInput): Promise<void>;
  deleteToken(token: string, userId: string): Promise<boolean>;
  deleteTokens(tokens: string[]): Promise<number>;
  listActiveRecipients(): Promise<PushRecipient[]>;
}

interface RecipientRow {
  token: string;
  user_id: string;
  role: UserRole;
  oidc_groups: string[] | null;
  platform: PushPlatform;
}

export class PostgresPushTokenStore implements PushTokenStore {
  constructor(
    private readonly db: SqlExecutor,
    private readonly now: () => number = Date.now,
  ) {}

  async upsertToken(input: UpsertPushTokenInput): Promise<void> {
    await this.db.query(
      `
      INSERT INTO device_push_tokens (token, user_id, session_id, platform, device_name)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (token) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        session_id = EXCLUDED.session_id,
        platform = EXCLUDED.platform,
        device_name = EXCLUDED.device_name,
        updated_at = now()
      `,
      [input.token, input.userId, input.sessionId, input.platform, input.deviceName ?? null],
    );
  }

  async deleteToken(token: string, userId: string): Promise<boolean> {
    const result = await this.db.query(
      "DELETE FROM device_push_tokens WHERE token = $1 AND user_id = $2",
      [token, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async deleteTokens(tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    const result = await this.db.query("DELETE FROM device_push_tokens WHERE token = ANY($1)", [
      tokens,
    ]);
    return result.rowCount ?? 0;
  }

  async listActiveRecipients(): Promise<PushRecipient[]> {
    const result = await this.db.query<RecipientRow>(
      `
      SELECT t.token, t.user_id, u.role, u.oidc_groups, t.platform
      FROM device_push_tokens t
      JOIN users u ON u.id = t.user_id
      JOIN sessions s ON s.id = t.session_id
      WHERE u.disabled_at IS NULL AND s.expires_at > $1
      ORDER BY t.created_at ASC
      `,
      [new Date(this.now())],
    );
    return result.rows.map(({ token, user_id, role, oidc_groups, platform }) => ({
      token,
      userId: user_id,
      role,
      groups: Array.isArray(oidc_groups) ? oidc_groups : [],
      platform,
    }));
  }
}

/** In-memory PushTokenStore for tests. Users and sessions come from the given auth store. */
export class MemoryPushTokenStore implements PushTokenStore {
  private readonly tokens = new Map<string, UpsertPushTokenInput>();

  constructor(private readonly auth: Pick<AuthStore, "listUsers" | "listUserSessions">) {}

  async upsertToken(input: UpsertPushTokenInput): Promise<void> {
    this.tokens.set(input.token, input);
  }

  async deleteToken(token: string, userId: string): Promise<boolean> {
    return this.tokens.get(token)?.userId === userId && this.tokens.delete(token);
  }

  async deleteTokens(tokens: string[]): Promise<number> {
    return tokens.filter((token) => this.tokens.delete(token)).length;
  }

  async listActiveRecipients(): Promise<PushRecipient[]> {
    const users = new Map((await this.auth.listUsers()).map((user) => [user.id, user]));
    const recipients: PushRecipient[] = [];
    for (const { token, userId, sessionId, platform } of this.tokens.values()) {
      const user = users.get(userId);
      if (!user || user.disabledAt) continue;
      const sessions = await this.auth.listUserSessions(userId);
      if (sessions.some(({ id }) => id === sessionId)) {
        recipients.push({ token, userId, role: user.role, groups: user.groups, platform });
      }
    }
    return recipients;
  }
}
