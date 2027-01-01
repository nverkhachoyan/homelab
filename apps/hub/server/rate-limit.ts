import crypto from "node:crypto";
import net from "node:net";
import type { Context, MiddlewareHandler } from "hono";
import { parseBearerToken } from "./auth.js";
import { parseCidrEntry, type TrustProxyMode } from "./config.js";
import type { AppEnv } from "./routes/context.js";

const MAX_RATE_LIMIT_BUCKETS = 5_000;

export interface RateLimitConfig {
  max: number;
  windowMs: number;
}

export const DEFAULT_API_RATE_LIMIT: RateLimitConfig = {
  max: 60,
  windowMs: 60_000,
};

export function createRateLimiter(config: RateLimitConfig, now: () => number = Date.now) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  let lastSweepAt = 0;

  return function allow(key: string, cost = 1): { allowed: boolean; retryAfterSec?: number } {
    const units = Math.max(1, Math.floor(cost));
    const nowMs = now();
    if (buckets.size > 1_000 && nowMs - lastSweepAt >= config.windowMs) {
      lastSweepAt = nowMs;
      for (const [k, entry] of buckets) {
        if (entry.resetAt <= nowMs) buckets.delete(k);
      }
    }
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      if (!existing && buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      if (units > config.max) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil(config.windowMs / 1000)),
        };
      }
      buckets.set(key, { count: units, resetAt: nowMs + config.windowMs });
      return { allowed: true };
    }
    if (existing.count + units > config.max) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
      };
    }
    existing.count += units;
    return { allowed: true };
  };
}

function normalizeIp(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const mappedV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  if (mappedV4 && net.isIP(mappedV4[1]) === 4) return mappedV4[1];
  const version = net.isIP(trimmed);
  if (version === 4) return trimmed;
  if (version === 6) return trimmed.toLowerCase();
  return undefined;
}

export function createTrustedProxyMatcher(
  cidrs: readonly string[],
): ((ip: string) => boolean) | null {
  if (!cidrs.length) return null;
  const blockList = new net.BlockList();
  for (const cidr of cidrs) {
    const parsed = parseCidrEntry(cidr);
    if (!parsed) throw new Error(`Invalid trustedProxyCidrs entry: ${cidr}`);
    if (parsed.prefix === undefined) {
      blockList.addAddress(parsed.address, parsed.family);
    } else {
      blockList.addSubnet(parsed.address, parsed.prefix, parsed.family);
    }
  }
  return (ip: string) => {
    const version = net.isIP(ip);
    if (version === 0) return false;
    return blockList.check(ip, version === 4 ? "ipv4" : "ipv6");
  };
}

function extractForwardedIp(
  headerValue: string | undefined,
  isTrustedProxy: ((ip: string) => boolean) | null,
): string | undefined {
  if (!headerValue) return undefined;
  const parts = headerValue
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return undefined;

  let lastTrusted: string | undefined;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const ip = normalizeIp(parts[i]);
    if (!ip) return undefined;
    if (isTrustedProxy?.(ip)) {
      lastTrusted = ip;
      continue;
    }
    return ip;
  }
  return lastTrusted;
}

export function resolveClientIp(
  c: Context,
  trustProxy: TrustProxyMode,
  isTrustedProxy: ((ip: string) => boolean) | null,
): string {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  const peerIp = normalizeIp(incoming?.socket?.remoteAddress);

  if (trustProxy === "none") {
    return peerIp ?? "local";
  }

  // When trustedProxyCidrs is configured on a real Node socket, only trust
  // forwarding headers if the direct TCP peer is itself a trusted proxy.
  if (isTrustedProxy && incoming !== undefined && (!peerIp || !isTrustedProxy(peerIp))) {
    return peerIp ?? "local";
  }

  if (trustProxy === "cloudflare") {
    const cfIp = normalizeIp(c.req.header("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  const forwarded = extractForwardedIp(c.req.header("x-forwarded-for"), isTrustedProxy);
  return forwarded ?? peerIp ?? "local";
}

export interface CallerRateLimitOptions {
  bucket: string;
  config?: RateLimitConfig;
  trustProxy?: TrustProxyMode;
  trustedProxyCidrs?: readonly string[];
  now?: () => number;
}

export type CallerRateLimitChecker = (c: Context<AppEnv>, cost?: number) => Response | null;

/** Creates a per-caller rate-limit check keyed by session ID, hashed bearer token, user/email, or client IP. */
export function createCallerRateLimiter({
  bucket,
  config = DEFAULT_API_RATE_LIMIT,
  trustProxy = "none",
  trustedProxyCidrs = [],
  now = Date.now,
}: CallerRateLimitOptions): CallerRateLimitChecker {
  const allow = createRateLimiter(config, now);
  const isTrustedProxy = createTrustedProxyMatcher(trustedProxyCidrs);

  return (c, cost = 1) => {
    const sessionId = c.get("sessionId");
    const bearer = parseBearerToken(c.req.header("authorization"));
    const userId = c.get("user")?.id;
    const email = c.get("userEmail");

    let caller: string;
    if (sessionId) {
      caller = `session:${sessionId}`;
    } else if (bearer) {
      const hash = crypto.createHash("sha256").update(bearer).digest("hex").slice(0, 16);
      caller = `token:${hash}`;
    } else if (userId) {
      caller = `user:${userId}`;
    } else if (email) {
      caller = `email:${email}`;
    } else {
      caller = `ip:${resolveClientIp(c, trustProxy, isTrustedProxy).slice(0, 64)}`;
    }

    const result = allow(`${bucket}:${caller}`, cost);
    if (!result.allowed) {
      if (result.retryAfterSec) c.header("Retry-After", String(result.retryAfterSec));
      c.set("rejectReason", `rate limited (${bucket})`);
      return c.json({ error: "too many requests" }, 429);
    }
    return null;
  };
}

/** Per-caller rate-limiting middleware keyed by session ID, hashed bearer token, user/email, or client IP. */
export function createCallerRateLimitMiddleware(
  options: CallerRateLimitOptions,
): MiddlewareHandler<AppEnv> {
  const check = createCallerRateLimiter(options);
  return async (c, next) => {
    const limited = check(c, 1);
    if (limited) return limited;
    return next();
  };
}
