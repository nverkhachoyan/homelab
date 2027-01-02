import crypto from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  max,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { timingSafeEqualString } from "../auth.js";
import { errorMessage } from "../errors.js";
import { isUuid } from "../id.js";
import { createLogger } from "../logger.js";
import type {
  AdminUserSummary,
  AuthSessionSummary,
  AuthUser,
  SessionKind,
  UserRole,
} from "../types.js";
import type { HubDb } from "./client.js";
import { authHandoffCodes, sessions, users } from "./schema.js";

const log = createLogger("auth-store");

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
  refreshedTtlMs?: number;
}

export interface CreateHandoffInput {
  userId: string;
  deviceName?: string;
  codeChallenge?: string;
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
    options: { kind: SessionKind; slidingTtlMs?: number; maxAbsoluteTtlMs?: number },
  ): Promise<ValidatedSession | null>;
  revokeSessionByToken(token: string): Promise<boolean>;
  revokeSessionById(sessionId: string, userId: string): Promise<boolean>;
  revokeAllUserSessions(userId: string): Promise<number>;
  listUserSessions(userId: string, currentSessionId?: string): Promise<AuthSessionSummary[]>;
  listUsers(): Promise<AdminUserSummary[]>;
  userExists(userId: string): Promise<boolean>;
  /** The user as they are now, or null if they are disabled or gone. */
  getActiveUser(userId: string): Promise<AuthUser | null>;
  setUserDisabled(userId: string, disabled: boolean): Promise<boolean>;
  syncUserGroupsByOidcSub(
    memberships: ReadonlyMap<string, { groups?: string[]; role?: UserRole; disabled?: boolean }>,
    options?: { disableMissing?: boolean; missingCreatedBefore?: Date },
  ): Promise<number>;
  createHandoffCode(input: CreateHandoffInput): Promise<string>;
  consumeHandoffCode(code: string, codeVerifier?: string): Promise<ConsumedHandoff | null>;
  pruneExpired(): Promise<void>;
}

export function generateSecretToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function hashSecretToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function normalizeGroups(groups: string[] | null | undefined): string[] {
  if (!Array.isArray(groups)) return [];
  return [...new Set(groups.map((g) => g.trim()).filter(Boolean))].sort();
}

function toAuthUser(row: {
  id: string;
  email: string | null;
  name: string;
  role: UserRole;
  oidcGroups: string[] | null;
}): AuthUser & { groups: string[] } {
  return {
    id: row.id,
    ...(row.email ? { email: row.email } : {}),
    name: row.name,
    role: row.role,
    groups: normalizeGroups(row.oidcGroups),
  };
}

function toStoredUser(row: typeof users.$inferSelect): StoredUser {
  return {
    ...toAuthUser(row),
    oidcSub: row.oidcSub,
    disabledAt: row.disabledAt,
  };
}

export class PostgresAuthStore implements AuthStore {
  constructor(
    private readonly db: HubDb,
    private readonly now: () => number = Date.now,
  ) {}

  async upsertUserFromOidc(input: UpsertOidcUserInput): Promise<StoredUser> {
    const groups = normalizeGroups(input.groups);
    const [row] = await this.db
      .insert(users)
      .values({
        oidcSub: input.sub,
        email: input.email ?? null,
        name: input.name,
        role: input.role,
        oidcGroups: groups,
      })
      .onConflictDoUpdate({
        target: users.oidcSub,
        set: {
          email: sql`excluded.email`,
          name: sql`excluded.name`,
          role: sql`excluded.role`,
          oidcGroups: sql`excluded.oidc_groups`,
          updatedAt: sql`now()`,
        },
      })
      .returning();
    return toStoredUser(row);
  }

  async createSession(input: CreateSessionInput): Promise<CreatedSession> {
    const token = generateSecretToken();
    const tokenHash = hashSecretToken(token);
    const nowDate = new Date(this.now());
    const expiresAt = new Date(this.now() + input.ttlMs);
    const [row] = await this.db
      .insert(sessions)
      .values({
        tokenHash,
        userId: input.userId,
        kind: input.kind,
        deviceName: input.deviceName ?? null,
        expiresAt,
        lastSeenAt: nowDate,
        createdAt: nowDate,
      })
      .returning({ id: sessions.id });
    return { token, sessionId: row.id, expiresAt };
  }

  async validateSession(
    token: string,
    options: { kind: SessionKind; slidingTtlMs?: number; maxAbsoluteTtlMs?: number },
  ): Promise<ValidatedSession | null> {
    if (!token) return null;
    const tokenHash = hashSecretToken(token);
    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    const [row] = await this.db
      .select({
        sessionId: sessions.id,
        kind: sessions.kind,
        createdAt: sessions.createdAt,
        expiresAt: sessions.expiresAt,
        lastSeenAt: sessions.lastSeenAt,
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        oidcGroups: users.oidcGroups,
        disabledAt: users.disabledAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          eq(sessions.kind, options.kind),
          gt(sessions.expiresAt, nowDate),
        ),
      );
    if (!row || row.disabledAt) return null;

    const maxAbsoluteTtlMs =
      options.maxAbsoluteTtlMs ??
      (options.slidingTtlMs !== undefined ? options.slidingTtlMs * 2 : undefined);
    const absoluteExpiresAtMs =
      maxAbsoluteTtlMs !== undefined ? row.createdAt.getTime() + maxAbsoluteTtlMs : undefined;
    if (absoluteExpiresAtMs !== undefined && nowMs >= absoluteExpiresAtMs) {
      await this.db
        .delete(sessions)
        .where(eq(sessions.tokenHash, tokenHash))
        .catch((err) =>
          log.warn(`could not delete expired session ${row.sessionId}: ${errorMessage(err)}`),
        );
      return null;
    }

    let expiresAt = row.expiresAt;
    let refreshedTtlMs: number | undefined;
    if (options.slidingTtlMs && nowMs - row.lastSeenAt.getTime() >= SLIDE_TOUCH_INTERVAL_MS) {
      const candidateMs = nowMs + options.slidingTtlMs;
      const boundedMs =
        absoluteExpiresAtMs !== undefined
          ? Math.min(candidateMs, absoluteExpiresAtMs)
          : candidateMs;
      const nextExpiresAt = new Date(Math.max(row.expiresAt.getTime(), boundedMs));
      try {
        await this.db
          .update(sessions)
          .set({ lastSeenAt: nowDate, expiresAt: nextExpiresAt })
          .where(eq(sessions.tokenHash, tokenHash));
        if (nextExpiresAt.getTime() > row.expiresAt.getTime()) {
          refreshedTtlMs = Math.max(1_000, nextExpiresAt.getTime() - nowMs);
        }
        expiresAt = nextExpiresAt;
      } catch (err) {
        log.warn(`could not slide session ${row.sessionId}: ${errorMessage(err)}`);
      }
    }

    return {
      sessionId: row.sessionId,
      kind: row.kind,
      expiresAt,
      user: toAuthUser(row),
      ...(refreshedTtlMs !== undefined ? { refreshedTtlMs } : {}),
    };
  }

  async revokeSessionByToken(token: string): Promise<boolean> {
    if (!token) return false;
    const deleted = await this.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, hashSecretToken(token)))
      .returning({ id: sessions.id });
    return deleted.length > 0;
  }

  async revokeSessionById(sessionId: string, userId: string): Promise<boolean> {
    if (!isUuid(sessionId) || !isUuid(userId)) return false;
    const deleted = await this.db
      .delete(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
      .returning({ id: sessions.id });
    return deleted.length > 0;
  }

  async revokeAllUserSessions(userId: string): Promise<number> {
    if (!isUuid(userId)) return 0;
    const deleted = await this.db
      .delete(sessions)
      .where(eq(sessions.userId, userId))
      .returning({ id: sessions.id });
    return deleted.length;
  }

  async listUsers(): Promise<AdminUserSummary[]> {
    const nowDate = new Date(this.now());
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        oidcGroups: users.oidcGroups,
        disabledAt: users.disabledAt,
        createdAt: users.createdAt,
        activeSessionCount: sql<number>`count(${sessions.id}) filter (where ${sessions.expiresAt} > ${nowDate})::int`,
        lastSeenAt: max(sessions.lastSeenAt),
      })
      .from(users)
      .leftJoin(sessions, eq(sessions.userId, users.id))
      .groupBy(users.id)
      .orderBy(asc(users.role), asc(users.createdAt));

    return rows.map((row) => ({
      ...toAuthUser(row),
      disabledAt: row.disabledAt ? row.disabledAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      activeSessionCount: Number(row.activeSessionCount ?? 0),
      lastSeenAt: row.lastSeenAt ? new Date(row.lastSeenAt).toISOString() : null,
    }));
  }

  async userExists(userId: string): Promise<boolean> {
    if (!isUuid(userId)) return false;
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return Boolean(row);
  }

  async getActiveUser(userId: string): Promise<AuthUser | null> {
    if (!isUuid(userId)) return null;
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.disabledAt)))
      .limit(1);
    return row ? toAuthUser(row) : null;
  }

  async syncUserGroupsByOidcSub(
    memberships: ReadonlyMap<string, { groups?: string[]; role?: UserRole; disabled?: boolean }>,
    options: { disableMissing?: boolean; missingCreatedBefore?: Date } = {},
  ): Promise<number> {
    if (memberships.size === 0) return 0;
    const nowDate = new Date(this.now());
    return this.db.transaction(async (tx) => {
      let updated = 0;
      const disabledByFlag: string[] = [];
      const disabledByAbsence: string[] = [];
      const revokedGroupLossIds: string[] = [];

      for (const [sub, { groups, role, disabled }] of memberships) {
        if (Array.isArray(groups) && role !== undefined) {
          const nextGroups = normalizeGroups(groups);
          const rows = await tx
            .update(users)
            .set({
              oidcGroups: nextGroups,
              role,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(users.oidcSub, sub),
                or(ne(users.oidcGroups, nextGroups), ne(users.role, role)),
              ),
            )
            .returning({ id: users.id });
          updated += rows.length;

          if (!disabled && role !== "admin" && nextGroups.length === 0) {
            for (const row of rows) revokedGroupLossIds.push(row.id);
          }
        }

        if (disabled) {
          const disabledRows = await tx
            .update(users)
            .set({ disabledAt: nowDate, updatedAt: sql`now()` })
            .where(and(eq(users.oidcSub, sub), isNull(users.disabledAt)))
            .returning({ id: users.id });
          for (const row of disabledRows) disabledByFlag.push(row.id);
        }
      }

      if (options.disableMissing) {
        const presentSubs = [...memberships.keys()];
        const missingConditions = [
          isNull(users.disabledAt),
          notInArray(users.oidcSub, presentSubs),
        ];
        if (options.missingCreatedBefore) {
          missingConditions.push(lt(users.createdAt, options.missingCreatedBefore));
        }
        const missingRows = await tx
          .update(users)
          .set({ disabledAt: nowDate, updatedAt: sql`now()` })
          .where(and(...missingConditions))
          .returning({ id: users.id });
        for (const row of missingRows) disabledByAbsence.push(row.id);
      }

      const disabledUserIds = [...disabledByFlag, ...disabledByAbsence];
      if (disabledUserIds.length > 0) {
        await tx.delete(sessions).where(inArray(sessions.userId, disabledUserIds));
        await tx.delete(authHandoffCodes).where(inArray(authHandoffCodes.userId, disabledUserIds));
        updated += disabledUserIds.length;
        if (disabledByFlag.length > 0) {
          log.warn(`disabled ${disabledByFlag.length} user(s) marked disabled in Pocket ID`);
        }
        if (disabledByAbsence.length > 0) {
          log.warn(`disabled ${disabledByAbsence.length} user(s) removed from Pocket ID`);
        }
      }

      if (revokedGroupLossIds.length > 0) {
        await tx.delete(sessions).where(inArray(sessions.userId, revokedGroupLossIds));
        await tx
          .delete(authHandoffCodes)
          .where(inArray(authHandoffCodes.userId, revokedGroupLossIds));
        log.warn(
          `revoked sessions for ${revokedGroupLossIds.length} user(s) who lost all OIDC groups`,
        );
      }

      return updated;
    });
  }

  async setUserDisabled(userId: string, disabled: boolean): Promise<boolean> {
    if (!isUuid(userId)) return false;
    return this.db.transaction(async (tx) => {
      const updated = await tx
        .update(users)
        .set({
          disabledAt: disabled ? new Date(this.now()) : null,
          updatedAt: sql`now()`,
        })
        .where(eq(users.id, userId))
        .returning({ id: users.id });
      if (updated.length === 0) return false;
      if (disabled) {
        await tx.delete(sessions).where(eq(sessions.userId, userId));
        await tx.delete(authHandoffCodes).where(eq(authHandoffCodes.userId, userId));
      }
      return true;
    });
  }

  async listUserSessions(userId: string, currentSessionId?: string): Promise<AuthSessionSummary[]> {
    if (!isUuid(userId)) return [];
    const rows = await this.db
      .select({
        id: sessions.id,
        kind: sessions.kind,
        deviceName: sessions.deviceName,
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date(this.now()))))
      .orderBy(desc(sessions.lastSeenAt));

    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      ...(row.deviceName ? { deviceName: row.deviceName } : {}),
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      current: row.id === currentSessionId,
    }));
  }

  async createHandoffCode(input: CreateHandoffInput): Promise<string> {
    const code = generateSecretToken();
    const nowDate = new Date(this.now());
    const expiresAt = new Date(this.now() + input.ttlMs);
    await this.db.insert(authHandoffCodes).values({
      codeHash: hashSecretToken(code),
      userId: input.userId,
      deviceName: input.deviceName ?? null,
      codeChallenge: input.codeChallenge ?? null,
      expiresAt,
      createdAt: nowDate,
    });
    return code;
  }

  async consumeHandoffCode(code: string, codeVerifier?: string): Promise<ConsumedHandoff | null> {
    if (!code) return null;
    const [consumed] = await this.db
      .delete(authHandoffCodes)
      .where(
        and(
          eq(authHandoffCodes.codeHash, hashSecretToken(code)),
          gt(authHandoffCodes.expiresAt, new Date(this.now())),
        ),
      )
      .returning({
        userId: authHandoffCodes.userId,
        deviceName: authHandoffCodes.deviceName,
        codeChallenge: authHandoffCodes.codeChallenge,
      });
    if (!consumed) return null;

    if (consumed.codeChallenge) {
      if (typeof codeVerifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
        return null;
      }
      const computed = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
      if (!timingSafeEqualString(computed, consumed.codeChallenge)) return null;
    } else if (codeVerifier !== undefined) {
      return null;
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, consumed.userId));
    if (!user || user.disabledAt) return null;

    return {
      user: toAuthUser(user),
      ...(consumed.deviceName ? { deviceName: consumed.deviceName } : {}),
    };
  }

  async pruneExpired(): Promise<void> {
    const nowDate = new Date(this.now());
    await this.db.delete(sessions).where(lte(sessions.expiresAt, nowDate));
    await this.db.delete(authHandoffCodes).where(lte(authHandoffCodes.expiresAt, nowDate));
  }
}
