import { z } from "zod";
import type { OidcConfig } from "./config.js";
import type { UserRole } from "./types.js";

const TIMEOUT_MS = 10_000;
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
/** Margin subtracted from fetchedAt to tolerate slight clock skew between hub and Postgres. */
const CLOCK_SKEW_MARGIN_MS = 60_000;

// Pocket ID v3 moved admin endpoints under /api/admin/; keep v2 paths as 404 fallbacks.
const GROUP_PATHS = ["api/admin/user-groups", "api/admin/groups", "api/user-groups"] as const;
const USER_PATHS = ["api/admin/users", "api/users"] as const;

const paginationSchema = z
  .object({
    totalPages: z.number().int().nonnegative().optional(),
  })
  .optional();

const groupItemSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1),
  friendlyName: z.string().trim().optional(),
});

const groupsResponseSchema = z.object({
  data: z.array(groupItemSchema),
  pagination: paginationSchema,
});

const groupNameRef = z.object({ name: z.string().trim().min(1) });

const userItemSchema = z.object({
  id: z.string().min(1),
  disabled: z.boolean().optional(),
  userGroups: z.array(groupNameRef).optional(),
  groups: z.array(groupNameRef).optional(),
});

const usersResponseSchema = z.object({
  data: z.array(userItemSchema),
  pagination: paginationSchema,
});

export interface PocketIdGroup {
  name: string;
  friendlyName: string;
}

export interface PocketIdUserMembership {
  groups?: string[];
  role?: UserRole;
  disabled?: boolean;
}

export interface PocketIdSyncResult {
  groups: PocketIdGroup[];
  userMemberships: Map<string, PocketIdUserMembership>;
  /** True when all pages of users were fetched with complete pagination metadata. */
  complete: boolean;
  /** Timestamp captured before fetching Pocket ID users so concurrent sign-ins are not disabled. */
  fetchedAt: Date;
}

class NotFoundError extends Error {}

async function fetchPaginated<T>(
  baseUrl: string,
  path: string,
  apiKey: string,
  schema: z.ZodType<{ data: T[]; pagination?: { totalPages?: number } }>,
  fetchImpl: typeof fetch,
): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  let truncated = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = new URL(path, `${baseUrl.replace(/\/+$/, "")}/`);
    url.searchParams.set("pagination[page]", String(page));
    url.searchParams.set("pagination[limit]", String(PAGE_LIMIT));
    const res = await fetchImpl(url.toString(), {
      headers: { accept: "application/json", "X-API-Key": apiKey },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404 && page === 1) {
      throw new NotFoundError(`Pocket ID returned HTTP 404 for ${path}`);
    }
    if (!res.ok) {
      throw new Error(`Pocket ID returned HTTP ${res.status} for ${path}`);
    }
    const parsed = schema.parse(await res.json());
    items.push(...parsed.data);
    const totalPages = parsed.pagination?.totalPages;
    if (totalPages === undefined) {
      truncated = true;
      break;
    }
    if (page >= totalPages) break;
    if (parsed.data.length === 0 || page === MAX_PAGES) {
      truncated = true;
      break;
    }
  }
  return { items, truncated };
}

async function fetchFirstAvailable<T>(
  baseUrl: string,
  paths: readonly string[],
  apiKey: string,
  schema: z.ZodType<{ data: T[]; pagination?: { totalPages?: number } }>,
  fetchImpl: typeof fetch,
): Promise<{ items: T[]; truncated: boolean }> {
  let lastError: unknown;
  for (const path of paths) {
    try {
      return await fetchPaginated(baseUrl, path, apiKey, schema, fetchImpl);
    } catch (err) {
      if (err instanceof NotFoundError) {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError ?? new Error("Pocket ID endpoint not found");
}

export async function syncPocketId(
  oidc: Pick<OidcConfig, "issuer" | "apiUrl" | "apiKey" | "adminGroup">,
  fetchImpl: typeof fetch = fetch,
): Promise<PocketIdSyncResult> {
  if (!oidc.apiKey) {
    throw new Error("Pocket ID API key is not configured");
  }
  const baseUrl = oidc.apiUrl ?? oidc.issuer;
  const fetchedAt = new Date(Date.now() - CLOCK_SKEW_MARGIN_MS);
  const [rawGroupsResult, rawUsersResult] = await Promise.all([
    fetchFirstAvailable(baseUrl, GROUP_PATHS, oidc.apiKey, groupsResponseSchema, fetchImpl),
    fetchFirstAvailable(baseUrl, USER_PATHS, oidc.apiKey, usersResponseSchema, fetchImpl),
  ]);

  const groups: PocketIdGroup[] = [];
  const seen = new Set<string>();
  for (const group of rawGroupsResult.items) {
    if (group.name === oidc.adminGroup || seen.has(group.name)) continue;
    seen.add(group.name);
    groups.push({ name: group.name, friendlyName: group.friendlyName || group.name });
  }

  const userMemberships = new Map<string, PocketIdUserMembership>();
  for (const user of rawUsersResult.items) {
    const rawRefs = Array.isArray(user.userGroups)
      ? user.userGroups
      : Array.isArray(user.groups)
        ? user.groups
        : undefined;
    if (rawRefs === undefined) {
      userMemberships.set(user.id, {
        ...(user.disabled ? { disabled: true } : {}),
      });
      continue;
    }
    const names = [...new Set(rawRefs.map(({ name }) => name))];
    const role: UserRole = names.includes(oidc.adminGroup) ? "admin" : "member";
    userMemberships.set(user.id, {
      groups: names,
      role,
      ...(user.disabled ? { disabled: true } : {}),
    });
  }

  return { groups, userMemberships, complete: !rawUsersResult.truncated, fetchedAt };
}
