import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import type { UserRole } from "../types.js";
import { generateSecretToken, hashSecretToken } from "./auth-store.js";
import type { HubDb } from "./client.js";
import { devicePushTokens, sessions, users } from "./schema.js";

export type PushPlatform = "ios" | "android";

export interface UpsertPushTokenInput {
  token: string;
  userId: string;
  sessionId: string;
  platform: PushPlatform;
  deviceName?: string;
}

export interface UpsertPushTokenResult {
  /** Returned once; only its hash is stored. Registering the device again replaces it. */
  snapshotToken: string;
}

export interface ValidatedSnapshotDevice {
  userId: string;
  role: UserRole;
  groups: string[];
  platform: PushPlatform;
}

export interface PushRecipient {
  token: string;
  userId: string;
  role: UserRole;
  groups?: string[];
  platform: PushPlatform;
}

export interface PushTokenStore {
  upsertToken(input: UpsertPushTokenInput): Promise<UpsertPushTokenResult>;
  validateSnapshotToken(token: string): Promise<ValidatedSnapshotDevice | null>;
  deleteToken(token: string, userId: string): Promise<boolean>;
  deleteTokens(tokens: string[]): Promise<number>;
  deleteTokensBefore?(entries: ReadonlyArray<{ token: string; before: Date }>): Promise<number>;
  listActiveRecipients(): Promise<PushRecipient[]>;
}

export class PostgresPushTokenStore implements PushTokenStore {
  constructor(
    private readonly db: HubDb,
    private readonly now: () => number = Date.now,
  ) {}

  async upsertToken(input: UpsertPushTokenInput): Promise<UpsertPushTokenResult> {
    const nowDate = new Date(this.now());
    const snapshotToken = generateSecretToken();
    await this.db
      .insert(devicePushTokens)
      .values({
        token: input.token,
        userId: input.userId,
        sessionId: input.sessionId,
        platform: input.platform,
        deviceName: input.deviceName ?? null,
        snapshotTokenHash: hashSecretToken(snapshotToken),
        createdAt: nowDate,
        updatedAt: nowDate,
      })
      .onConflictDoUpdate({
        target: devicePushTokens.token,
        set: {
          userId: sql`excluded.user_id`,
          sessionId: sql`excluded.session_id`,
          platform: sql`excluded.platform`,
          deviceName: sql`excluded.device_name`,
          snapshotTokenHash: sql`excluded.snapshot_token_hash`,
          updatedAt: nowDate,
        },
      });
    return { snapshotToken };
  }

  async validateSnapshotToken(token: string): Promise<ValidatedSnapshotDevice | null> {
    if (typeof token !== "string" || !token) return null;
    const [row] = await this.db
      .select({
        userId: devicePushTokens.userId,
        role: users.role,
        oidcGroups: users.oidcGroups,
        platform: devicePushTokens.platform,
      })
      .from(devicePushTokens)
      .innerJoin(users, eq(users.id, devicePushTokens.userId))
      .innerJoin(sessions, eq(sessions.id, devicePushTokens.sessionId))
      .where(
        and(
          eq(devicePushTokens.snapshotTokenHash, hashSecretToken(token)),
          isNull(users.disabledAt),
          gt(sessions.expiresAt, new Date(this.now())),
        ),
      );
    if (!row) return null;

    const { userId, role, oidcGroups, platform } = row;
    return { userId, role, groups: Array.isArray(oidcGroups) ? oidcGroups : [], platform };
  }

  async deleteToken(token: string, userId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(devicePushTokens)
      .where(and(eq(devicePushTokens.token, token), eq(devicePushTokens.userId, userId)))
      .returning({ token: devicePushTokens.token });
    return deleted.length > 0;
  }

  async deleteTokens(tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    const deleted = await this.db
      .delete(devicePushTokens)
      .where(inArray(devicePushTokens.token, tokens))
      .returning({ token: devicePushTokens.token });
    return deleted.length;
  }

  async deleteTokensBefore(
    entries: ReadonlyArray<{ token: string; before: Date }>,
  ): Promise<number> {
    if (entries.length === 0) return 0;
    let total = 0;
    for (const { token, before } of entries) {
      const deleted = await this.db
        .delete(devicePushTokens)
        .where(and(eq(devicePushTokens.token, token), lte(devicePushTokens.updatedAt, before)))
        .returning({ token: devicePushTokens.token });
      total += deleted.length;
    }
    return total;
  }

  async listActiveRecipients(): Promise<PushRecipient[]> {
    const rows = await this.db
      .select({
        token: devicePushTokens.token,
        userId: devicePushTokens.userId,
        role: users.role,
        oidcGroups: users.oidcGroups,
        platform: devicePushTokens.platform,
      })
      .from(devicePushTokens)
      .innerJoin(users, eq(users.id, devicePushTokens.userId))
      .innerJoin(sessions, eq(sessions.id, devicePushTokens.sessionId))
      .where(and(isNull(users.disabledAt), gt(sessions.expiresAt, new Date(this.now()))))
      .orderBy(asc(devicePushTokens.createdAt));

    return rows.map(({ token, userId, role, oidcGroups, platform }) => ({
      token,
      userId,
      role,
      groups: Array.isArray(oidcGroups) ? oidcGroups : [],
      platform,
    }));
  }
}
