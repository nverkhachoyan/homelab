import crypto from "node:crypto";
import type {
  AdminUserSummary,
  AuthSessionSummary,
  AuthUser,
  SessionKind,
  UserRole,
} from "../types.js";
import type { SqlExecutor } from "./client.js";

/** Minimum interval between DB writes when sliding a session's last_seen_at / expires_at. */
const SLIDE_TOUCH_INTERVAL_MS = 60 * 60_000;

export interface StoredUser extends AuthUser {
  oidcSub: string;
  disabledAt: Date | null;
}

export interface UpsertOidcUserInput {
  sub: string;
  email?: string;
  name: string;
  role: UserRole;
  groups?: string[];
}

export interface CreateSessionInput {
  userId: string;
  kind: SessionKind;
  deviceName?: string;
  ttlMs: number;
}

export interface CreatedSession {
  token: string;
  sessionId: string;
  expiresAt: Date;
}

export interface ValidatedSession {
  sessionId: string;
  kind: SessionKind;
  expiresAt: Date;
  user: AuthUser;
}

export interface CreateHandoffInput {
  userId: string;
  deviceName?: string;
  ttlMs: number;
}

export interface ConsumedHandoff {
  user: AuthUser;
  deviceName?: string;
}

export interface AuthStore {
  upsertUserFromOidc(input: UpsertOidcUserInput): Promise<StoredUser>;
  createSession(input: CreateSessionInput): Promise<CreatedSession>;
  validateSession(
    token: string,
    options: { kind: SessionKind; slidingTtlMs?: number },
  ): Promise<ValidatedSession | null>;
  revokeSessionByToken(token: string): Promise<boolean>;
  revokeSessionById(sessionId: string, userId: string): Promise<boolean>;
  revokeAllUserSessions(userId: string): Promise<number>;
  listUserSessions(userId: string, currentSessionId?: string): Promise<AuthSessionSummary[]>;
  listUsers(): Promise<AdminUserSummary[]>;
  setUserDisabled(userId: string, disabled: boolean): Promise<boolean>;
  syncUserGroupsByOidcSub?(
    memberships: ReadonlyMap<string, { groups: string[]; role: UserRole }>,
  ): Promise<number>;
  createHandoffCode(input: CreateHandoffInput): Promise<string>;
  consumeHandoffCode(code: string): Promise<ConsumedHandoff | null>;
  pruneExpired(): Promise<void>;
}

export function generateSecretToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashSecretToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

interface UserRow {
  id: string;
  oidc_sub: string;
  email: string | null;
  name: string;
  role: UserRole;
  oidc_groups: string[] | null;
  disabled_at: Date | string | null;
}

interface SessionValidationRow {
  session_id: string;
  kind: SessionKind;
  expires_at: Date | string;
  last_seen_at: Date | string;
  user_id: string;
  email: string | null;
  name: string;
  role: UserRole;
  oidc_groups: string[] | null;
  disabled_at: Date | string | null;
}

interface SessionListRow {
  id: string;
  kind: SessionKind;
  device_name: string | null;
  created_at: Date | string;
  last_seen_at: Date | string;
  expires_at: Date | string;
}

interface HandoffConsumeRow {
  user_id: string;
  device_name: string | null;
  email: string | null;
  name: string;
  role: UserRole;
  oidc_groups: string[] | null;
  disabled_at: Date | string | null;
}

interface AdminUserRow {
  id: string;
  email: string | null;
  name: string;
  role: UserRole;
  oidc_groups: string[] | null;
  disabled_at: Date | string | null;
  created_at: Date | string;
  active_session_count: string | number;
  last_seen_at: Date | string | null;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function normalizeGroups(groups: string[] | null | undefined): string[] {
  return Array.isArray(groups) ? [...new Set(groups.filter(Boolean))] : [];
}

function toStoredUser(row: UserRow): StoredUser {
  return {
    id: row.id,
    oidcSub: row.oidc_sub,
    ...(row.email ? { email: row.email } : {}),
    name: row.name,
    role: row.role,
    groups: normalizeGroups(row.oidc_groups),
    disabledAt: row.disabled_at ? toDate(row.disabled_at) : null,
  };
}

export class PostgresAuthStore implements AuthStore {
  constructor(
    private readonly db: SqlExecutor,
    private readonly now: () => number = Date.now,
  ) {}

  async upsertUserFromOidc(input: UpsertOidcUserInput): Promise<StoredUser> {
    const groups = normalizeGroups(input.groups);
    const result = await this.db.query<UserRow>(
      `
      INSERT INTO users (oidc_sub, email, name, role, oidc_groups)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (oidc_sub) DO UPDATE SET
        email = EXCLUDED.email,
        name = EXCLUDED.name,
        role = EXCLUDED.role,
        oidc_groups = EXCLUDED.oidc_groups,
        updated_at = now()
      RETURNING id, oidc_sub, email, name, role, oidc_groups, disabled_at
      `,
      [input.sub, input.email ?? null, input.name, input.role, groups],
    );
    return toStoredUser(result.rows[0]);
  }

  async createSession(input: CreateSessionInput): Promise<CreatedSession> {
    const token = generateSecretToken();
    const tokenHash = hashSecretToken(token);
    const expiresAt = new Date(this.now() + input.ttlMs);
    const result = await this.db.query<{ id: string }>(
      `
      INSERT INTO sessions (token_hash, user_id, kind, device_name, expires_at)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id
      `,
      [tokenHash, input.userId, input.kind, input.deviceName ?? null, expiresAt],
    );
    return { token, sessionId: result.rows[0].id, expiresAt };
  }

  async validateSession(
    token: string,
    options: { kind: SessionKind; slidingTtlMs?: number },
  ): Promise<ValidatedSession | null> {
    if (!token) return null;
    const tokenHash = hashSecretToken(token);
    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    const result = await this.db.query<SessionValidationRow>(
      `
      SELECT
        s.id AS session_id,
        s.kind,
        s.expires_at,
        s.last_seen_at,
        u.id AS user_id,
        u.email,
        u.name,
        u.role,
        u.oidc_groups,
        u.disabled_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.kind = $2
        AND s.expires_at > $3
      `,
      [tokenHash, options.kind, nowDate],
    );
    const row = result.rows[0];
    if (!row || row.disabled_at) return null;

    let expiresAt = toDate(row.expires_at);
    const lastSeenAt = toDate(row.last_seen_at);
    if (options.slidingTtlMs && nowMs - lastSeenAt.getTime() >= SLIDE_TOUCH_INTERVAL_MS) {
      expiresAt = new Date(nowMs + options.slidingTtlMs);
      await this.db.query(
        "UPDATE sessions SET last_seen_at = $1, expires_at = $2 WHERE token_hash = $3",
        [nowDate, expiresAt, tokenHash],
      );
    }

    return {
      sessionId: row.session_id,
      kind: row.kind,
      expiresAt,
      user: {
        id: row.user_id,
        ...(row.email ? { email: row.email } : {}),
        name: row.name,
        role: row.role,
        groups: normalizeGroups(row.oidc_groups),
      },
    };
  }

  async revokeSessionByToken(token: string): Promise<boolean> {
    if (!token) return false;
    const result = await this.db.query("DELETE FROM sessions WHERE token_hash = $1", [
      hashSecretToken(token),
    ]);
    return (result.rowCount ?? 0) > 0;
  }

  async revokeSessionById(sessionId: string, userId: string): Promise<boolean> {
    const result = await this.db.query("DELETE FROM sessions WHERE id = $1 AND user_id = $2", [
      sessionId,
      userId,
    ]);
    return (result.rowCount ?? 0) > 0;
  }

  async revokeAllUserSessions(userId: string): Promise<number> {
    const result = await this.db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    return result.rowCount ?? 0;
  }

  async listUsers(): Promise<AdminUserSummary[]> {
    const result = await this.db.query<AdminUserRow>(
      `
      SELECT
        u.id,
        u.email,
        u.name,
        u.role,
        u.oidc_groups,
        u.disabled_at,
        u.created_at,
        COUNT(s.id) FILTER (WHERE s.expires_at > $1) AS active_session_count,
        MAX(s.last_seen_at) AS last_seen_at
      FROM users u
      LEFT JOIN sessions s ON s.user_id = u.id
      GROUP BY u.id
      ORDER BY u.role ASC, u.created_at ASC
      `,
      [new Date(this.now())],
    );
    return result.rows.map((row) => ({
      id: row.id,
      ...(row.email ? { email: row.email } : {}),
      name: row.name,
      role: row.role,
      groups: normalizeGroups(row.oidc_groups),
      disabledAt: row.disabled_at ? toDate(row.disabled_at).toISOString() : null,
      createdAt: toDate(row.created_at).toISOString(),
      activeSessionCount: Number(row.active_session_count ?? 0),
      lastSeenAt: row.last_seen_at ? toDate(row.last_seen_at).toISOString() : null,
    }));
  }

  async syncUserGroupsByOidcSub(
    memberships: ReadonlyMap<string, { groups: string[]; role: UserRole }>,
  ): Promise<number> {
    let updated = 0;
    for (const [sub, { groups, role }] of memberships) {
      const result = await this.db.query(
        `
        UPDATE users
        SET oidc_groups = $2, role = $3, updated_at = now()
        WHERE oidc_sub = $1
          AND (oidc_groups IS DISTINCT FROM $2 OR role IS DISTINCT FROM $3)
        `,
        [sub, normalizeGroups(groups), role],
      );
      updated += result.rowCount ?? 0;
    }
    return updated;
  }

  async setUserDisabled(userId: string, disabled: boolean): Promise<boolean> {
    const result = await this.db.query(
      "UPDATE users SET disabled_at = $2, updated_at = now() WHERE id = $1",
      [userId, disabled ? new Date(this.now()) : null],
    );
    if ((result.rowCount ?? 0) === 0) return false;
    if (disabled) {
      await this.revokeAllUserSessions(userId);
    }
    return true;
  }

  async listUserSessions(userId: string, currentSessionId?: string): Promise<AuthSessionSummary[]> {
    const result = await this.db.query<SessionListRow>(
      `
      SELECT id, kind, device_name, created_at, last_seen_at, expires_at
      FROM sessions
      WHERE user_id = $1 AND expires_at > $2
      ORDER BY last_seen_at DESC
      `,
      [userId, new Date(this.now())],
    );
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      ...(row.device_name ? { deviceName: row.device_name } : {}),
      createdAt: toDate(row.created_at).toISOString(),
      lastSeenAt: toDate(row.last_seen_at).toISOString(),
      expiresAt: toDate(row.expires_at).toISOString(),
      current: row.id === currentSessionId,
    }));
  }

  async createHandoffCode(input: CreateHandoffInput): Promise<string> {
    const code = generateSecretToken();
    const expiresAt = new Date(this.now() + input.ttlMs);
    await this.db.query(
      `
      INSERT INTO auth_handoff_codes (code_hash, user_id, device_name, expires_at)
      VALUES ($1, $2, $3, $4)
      `,
      [hashSecretToken(code), input.userId, input.deviceName ?? null, expiresAt],
    );
    return code;
  }

  async consumeHandoffCode(code: string): Promise<ConsumedHandoff | null> {
    if (!code) return null;
    const result = await this.db.query<HandoffConsumeRow>(
      `
      WITH consumed AS (
        DELETE FROM auth_handoff_codes
        WHERE code_hash = $1 AND expires_at > $2
        RETURNING user_id, device_name
      )
      SELECT
        c.user_id,
        c.device_name,
        u.email,
        u.name,
        u.role,
        u.oidc_groups,
        u.disabled_at
      FROM consumed c
      JOIN users u ON u.id = c.user_id
      `,
      [hashSecretToken(code), new Date(this.now())],
    );
    const row = result.rows[0];
    if (!row || row.disabled_at) return null;
    return {
      user: {
        id: row.user_id,
        ...(row.email ? { email: row.email } : {}),
        name: row.name,
        role: row.role,
        groups: normalizeGroups(row.oidc_groups),
      },
      ...(row.device_name ? { deviceName: row.device_name } : {}),
    };
  }

  async pruneExpired(): Promise<void> {
    const nowDate = new Date(this.now());
    await this.db.query("DELETE FROM sessions WHERE expires_at <= $1", [nowDate]);
    await this.db.query("DELETE FROM auth_handoff_codes WHERE expires_at <= $1", [nowDate]);
  }
}

interface MemorySessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  kind: SessionKind;
  deviceName?: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

interface MemoryHandoffRecord {
  userId: string;
  deviceName?: string;
  expiresAt: Date;
}

/** In-memory AuthStore for fast deterministic tests without a live PostgreSQL instance. */
export class MemoryAuthStore implements AuthStore {
  private readonly users = new Map<string, StoredUser & { createdAt: Date }>();
  private readonly usersBySub = new Map<string, string>();
  private readonly sessions = new Map<string, MemorySessionRecord>();
  private readonly handoffs = new Map<string, MemoryHandoffRecord>();

  constructor(private readonly now: () => number = Date.now) {}

  disableUser(userId: string): void {
    const user = this.users.get(userId);
    if (user) user.disabledAt = new Date(this.now());
  }

  async upsertUserFromOidc(input: UpsertOidcUserInput): Promise<StoredUser> {
    const groups = normalizeGroups(input.groups);
    const existingId = this.usersBySub.get(input.sub);
    if (existingId) {
      const existing = this.users.get(existingId);
      if (existing) {
        const updated = {
          ...existing,
          name: input.name,
          role: input.role,
          groups,
          ...(input.email ? { email: input.email } : { email: undefined }),
        };
        this.users.set(existingId, updated);
        const { createdAt: _createdAt, ...stored } = updated;
        return stored;
      }
    }
    const id = crypto.randomUUID();
    const user: StoredUser & { createdAt: Date } = {
      id,
      oidcSub: input.sub,
      ...(input.email ? { email: input.email } : {}),
      name: input.name,
      role: input.role,
      groups,
      disabledAt: null,
      createdAt: new Date(this.now()),
    };
    this.users.set(id, user);
    this.usersBySub.set(input.sub, id);
    const { createdAt: _createdAt, ...stored } = user;
    return stored;
  }

  async createSession(input: CreateSessionInput): Promise<CreatedSession> {
    const token = generateSecretToken();
    const tokenHash = hashSecretToken(token);
    const id = crypto.randomUUID();
    const nowDate = new Date(this.now());
    const expiresAt = new Date(this.now() + input.ttlMs);
    this.sessions.set(tokenHash, {
      id,
      tokenHash,
      userId: input.userId,
      kind: input.kind,
      deviceName: input.deviceName,
      createdAt: nowDate,
      lastSeenAt: nowDate,
      expiresAt,
    });
    return { token, sessionId: id, expiresAt };
  }

  async validateSession(
    token: string,
    options: { kind: SessionKind; slidingTtlMs?: number },
  ): Promise<ValidatedSession | null> {
    if (!token) return null;
    const record = this.sessions.get(hashSecretToken(token));
    const nowMs = this.now();
    if (!record || record.kind !== options.kind || record.expiresAt.getTime() <= nowMs) {
      return null;
    }
    const user = this.users.get(record.userId);
    if (!user || user.disabledAt) return null;
    if (options.slidingTtlMs && nowMs - record.lastSeenAt.getTime() >= SLIDE_TOUCH_INTERVAL_MS) {
      record.lastSeenAt = new Date(nowMs);
      record.expiresAt = new Date(nowMs + options.slidingTtlMs);
    }
    return {
      sessionId: record.id,
      kind: record.kind,
      expiresAt: record.expiresAt,
      user: {
        id: user.id,
        ...(user.email ? { email: user.email } : {}),
        name: user.name,
        role: user.role,
        groups: [...(user.groups ?? [])],
      },
    };
  }

  async revokeSessionByToken(token: string): Promise<boolean> {
    if (!token) return false;
    return this.sessions.delete(hashSecretToken(token));
  }

  async revokeSessionById(sessionId: string, userId: string): Promise<boolean> {
    for (const [hash, record] of this.sessions) {
      if (record.id === sessionId && record.userId === userId) {
        this.sessions.delete(hash);
        return true;
      }
    }
    return false;
  }

  async revokeAllUserSessions(userId: string): Promise<number> {
    let removed = 0;
    for (const [hash, record] of this.sessions) {
      if (record.userId === userId) {
        this.sessions.delete(hash);
        removed += 1;
      }
    }
    return removed;
  }

  async listUsers(): Promise<AdminUserSummary[]> {
    const nowMs = this.now();
    return [...this.users.values()]
      .sort((a, b) => a.role.localeCompare(b.role) || a.createdAt.getTime() - b.createdAt.getTime())
      .map((user) => {
        const userSessions = [...this.sessions.values()].filter((s) => s.userId === user.id);
        const active = userSessions.filter((s) => s.expiresAt.getTime() > nowMs);
        const latest = userSessions.reduce<Date | null>(
          (best, s) => (!best || s.lastSeenAt > best ? s.lastSeenAt : best),
          null,
        );
        return {
          id: user.id,
          ...(user.email ? { email: user.email } : {}),
          name: user.name,
          role: user.role,
          groups: [...(user.groups ?? [])],
          disabledAt: user.disabledAt ? user.disabledAt.toISOString() : null,
          createdAt: user.createdAt.toISOString(),
          activeSessionCount: active.length,
          lastSeenAt: latest ? latest.toISOString() : null,
        };
      });
  }

  async syncUserGroupsByOidcSub(
    memberships: ReadonlyMap<string, { groups: string[]; role: UserRole }>,
  ): Promise<number> {
    let updated = 0;
    for (const [sub, { groups, role }] of memberships) {
      const id = this.usersBySub.get(sub);
      if (!id) continue;
      const user = this.users.get(id);
      if (!user) continue;
      const nextGroups = normalizeGroups(groups);
      if (user.role !== role || JSON.stringify(user.groups ?? []) !== JSON.stringify(nextGroups)) {
        user.role = role;
        user.groups = nextGroups;
        updated += 1;
      }
    }
    return updated;
  }

  async setUserDisabled(userId: string, disabled: boolean): Promise<boolean> {
    const user = this.users.get(userId);
    if (!user) return false;
    user.disabledAt = disabled ? new Date(this.now()) : null;
    if (disabled) {
      await this.revokeAllUserSessions(userId);
    }
    return true;
  }

  async listUserSessions(userId: string, currentSessionId?: string): Promise<AuthSessionSummary[]> {
    const nowMs = this.now();
    return [...this.sessions.values()]
      .filter((record) => record.userId === userId && record.expiresAt.getTime() > nowMs)
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
      .map((record) => ({
        id: record.id,
        kind: record.kind,
        ...(record.deviceName ? { deviceName: record.deviceName } : {}),
        createdAt: record.createdAt.toISOString(),
        lastSeenAt: record.lastSeenAt.toISOString(),
        expiresAt: record.expiresAt.toISOString(),
        current: record.id === currentSessionId,
      }));
  }

  async createHandoffCode(input: CreateHandoffInput): Promise<string> {
    const code = generateSecretToken();
    this.handoffs.set(hashSecretToken(code), {
      userId: input.userId,
      deviceName: input.deviceName,
      expiresAt: new Date(this.now() + input.ttlMs),
    });
    return code;
  }

  async consumeHandoffCode(code: string): Promise<ConsumedHandoff | null> {
    if (!code) return null;
    const hash = hashSecretToken(code);
    const record = this.handoffs.get(hash);
    if (!record) return null;
    this.handoffs.delete(hash);
    if (record.expiresAt.getTime() <= this.now()) return null;
    const user = this.users.get(record.userId);
    if (!user || user.disabledAt) return null;
    return {
      user: {
        id: user.id,
        ...(user.email ? { email: user.email } : {}),
        name: user.name,
        role: user.role,
        groups: [...(user.groups ?? [])],
      },
      ...(record.deviceName ? { deviceName: record.deviceName } : {}),
    };
  }

  async pruneExpired(): Promise<void> {
    const nowMs = this.now();
    for (const [hash, record] of this.sessions) {
      if (record.expiresAt.getTime() <= nowMs) this.sessions.delete(hash);
    }
    for (const [hash, record] of this.handoffs) {
      if (record.expiresAt.getTime() <= nowMs) this.handoffs.delete(hash);
    }
  }
}
