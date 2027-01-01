import crypto from "node:crypto";
import net from "node:net";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
  type AuthResult,
  checkCookieCsrf,
  formatSessionCookie,
  isSecureOrigin,
  oidcTxCookieName,
  parseBearerToken,
  parseCookieHeader,
  sessionCookieName,
  sessionTtlMs,
  timingSafeEqualString,
} from "./auth.js";
import { type OidcConfig, parseCidrEntry, type TrustProxyMode } from "./config.js";
import type { AuthStore } from "./db/auth-store.js";
import { errorMessage } from "./errors.js";
import { readBody, upstream } from "./http.js";
import { createLogger } from "./logger.js";
import { createOidcClient, createPkcePair, type OidcClient } from "./oidc.js";
import type { AuthMeResponse } from "./types.js";

const log = createLogger("auth");
const TX_HKDF_INFO = "homelab-hub:oidc-tx-cookie:v1";
const TX_TTL_SECONDS = 600;
const HANDOFF_TTL_MS = 60_000;
const DEFAULT_RATE_LIMIT = { max: 30, windowMs: 60_000 };
const MAX_RATE_LIMIT_BUCKETS = 5_000;
const MAX_REDIRECT_URI_LENGTH = 512;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const EXPO_GO_SCHEMES = new Set(["exp", "exps"]);
const ALLOWED_AUTH_ERRORS = new Set([
  "access_denied",
  "invalid_state",
  "account_disabled",
  "auth_failed",
]);

const BROWSER_MATCHERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Edg\//, "Edge"],
  [/Firefox\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
  [/Expo|CFNetwork|okhttp/i, "Mobile App"],
];

const OS_MATCHERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Macintosh|Mac OS X/, "macOS"],
  [/Windows/, "Windows"],
  [/Linux/, "Linux"],
];

interface OidcTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  redirectUri?: string;
  clientCodeChallenge?: string;
  exp: number;
}

const exchangeSchema = z.object({
  code: z.string().min(1),
  codeVerifier: z.string().max(128).optional(),
  deviceName: z.string().trim().min(1).max(120).optional(),
});

export interface AuthRateLimitConfig {
  max: number;
  windowMs: number;
}

export interface AuthRoutesOptions {
  oidc?: OidcConfig;
  oidcClient?: OidcClient;
  authStore?: AuthStore;
  onUserSignedIn?(groups: readonly string[]): void;
  authenticate(headers: Headers): Promise<AuthResult>;
  rateLimit?: AuthRateLimitConfig;
  trustProxy?: TrustProxyMode;
  trustedProxyCidrs?: readonly string[];
  now?: () => number;
}

export function deriveTxSigningKey(clientSecret: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", clientSecret, "", TX_HKDF_INFO, 32));
}

function signTransaction(tx: OidcTransaction, key: Buffer): string {
  const encoded = Buffer.from(JSON.stringify(tx), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyTransaction(
  value: string | undefined,
  key: Buffer,
  nowMs: number = Date.now(),
): OidcTransaction | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot <= 0) return null;
  const encoded = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const expected = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  if (!timingSafeEqualString(sig, expected)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<OidcTransaction>;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.codeVerifier !== "string" ||
      typeof parsed.returnTo !== "string" ||
      (parsed.clientCodeChallenge !== undefined &&
        (typeof parsed.clientCodeChallenge !== "string" ||
          !PKCE_CHALLENGE_RE.test(parsed.clientCodeChallenge))) ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    return parsed as OidcTransaction;
  } catch {
    return null;
  }
}

function createRateLimiter(config: AuthRateLimitConfig, now: () => number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  let lastSweepAt = 0;

  return function allow(key: string): { allowed: boolean; retryAfterSec?: number } {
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
      buckets.set(key, { count: 1, resetAt: nowMs + config.windowMs });
      return { allowed: true };
    }
    if (existing.count >= config.max) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
      };
    }
    existing.count += 1;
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

function createTrustedProxyMatcher(cidrs: readonly string[]): ((ip: string) => boolean) | null {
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

function resolveClientIp(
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

function clientKey(
  c: Context,
  bucket: string,
  trustProxy: TrustProxyMode,
  isTrustedProxy: ((ip: string) => boolean) | null,
): string {
  const ip = resolveClientIp(c, trustProxy, isTrustedProxy).slice(0, 64);
  return `${bucket}:${ip}`;
}

export function sanitizeReturnTo(raw: string | undefined): string {
  if (!raw || raw.length > 512) return "/";
  // Reject ASCII control characters (including tabs/CR/LF) and backslashes that browsers strip/rewrite.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejecting control characters in redirect paths
  if (/[\x00-\x1f\x7f\\]/.test(raw)) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  try {
    const parsed = new URL(raw, "https://hub.invalid");
    if (parsed.origin !== "https://hub.invalid") return "/";
    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    // Re-check after dot-segment normalization (e.g. `/.//evil.com` -> `//evil.com`).
    if (!normalized.startsWith("/") || normalized.startsWith("//")) return "/";
    return normalized;
  } catch {
    return "/";
  }
}

export function validateMobileRedirectUri(
  raw: string | undefined,
  allowedSchemes: readonly string[],
): string | undefined {
  if (!raw || raw.length > MAX_REDIRECT_URI_LENGTH) return undefined;
  // Reject ASCII control characters, backslashes, and whitespace before URL parsing.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally rejecting control characters in redirect URIs
  if (/[\x00-\x1f\x7f\\]/.test(raw) || /\s/.test(raw)) return undefined;
  // Reject raw query/fragment delimiters so empty `?` or `#` cannot pass `parsed.search`/`parsed.hash`.
  if (raw.includes("?") || raw.includes("#")) return undefined;

  const schemeSep = raw.indexOf("://");
  if (schemeSep <= 0) return undefined;
  const pathStart = raw.indexOf("/", schemeSep + 3);
  if (pathStart === -1) return undefined;
  const rawAuthority = raw.slice(schemeSep + 3, pathStart);
  const rawPath = raw.slice(pathStart);
  // Reject empty userinfo (`scheme://@host/...`) and dot-segments before URL normalization.
  if (rawAuthority.includes("@")) return undefined;
  if (rawPath.split("/").some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment))) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (!allowedSchemes.some((allowed) => allowed.toLowerCase() === scheme)) return undefined;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return undefined;

  if (EXPO_GO_SCHEMES.has(scheme)) {
    if (
      !parsed.hostname ||
      parsed.hostname.includes("%") ||
      rawAuthority.endsWith(":") ||
      rawPath !== "/--/auth/callback" ||
      parsed.pathname !== "/--/auth/callback"
    ) {
      return undefined;
    }
    return parsed.toString();
  }

  if (
    rawAuthority !== "auth" ||
    parsed.host !== "auth" ||
    rawPath !== "/callback" ||
    parsed.pathname !== "/callback"
  ) {
    return undefined;
  }
  return `${scheme}://auth/callback`;
}

export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = BROWSER_MATCHERS.find(([re]) => re.test(userAgent))?.[1] ?? "Browser";
  const os = OS_MATCHERS.find(([re]) => re.test(userAgent))?.[1];
  return os ? `${browser} on ${os}` : browser;
}

function formatCookie(
  name: string,
  value: string,
  options: { maxAge: number; path: string; secure: boolean },
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

function clearSessionCookie(c: Context, secure: boolean): void {
  c.header("Set-Cookie", formatSessionCookie("", 0, secure));
}

function callbackUrl(oidc: OidcConfig): string {
  return `${oidc.publicUrl.replace(/\/+$/, "")}/api/auth/callback`;
}

function redirectWithError(c: Context, code: string, mobileRedirectUri?: string) {
  const safeCode = ALLOWED_AUTH_ERRORS.has(code) ? code : "auth_failed";
  if (!mobileRedirectUri) return c.redirect(`/?authError=${encodeURIComponent(safeCode)}`, 302);
  const target = new URL(mobileRedirectUri);
  target.searchParams.set("authError", safeCode);
  return c.redirect(target.toString(), 302);
}

export function createAuthRoutes({
  oidc,
  oidcClient,
  authStore,
  onUserSignedIn,
  authenticate,
  rateLimit = DEFAULT_RATE_LIMIT,
  trustProxy = "none",
  trustedProxyCidrs = [],
  now = Date.now,
}: AuthRoutesOptions) {
  const app = new Hono();
  const oidcEnabled = Boolean(oidc && authStore);
  const client = oidc ? (oidcClient ?? createOidcClient(oidc)) : undefined;
  const txKey = oidc ? deriveTxSigningKey(oidc.clientSecret) : undefined;
  const secure = isSecureOrigin(oidc);
  const txCookieName = oidcTxCookieName(secure);
  const sessCookieName = sessionCookieName(secure);
  const allowRequest = createRateLimiter(rateLimit, now);
  const isTrustedProxy = createTrustedProxyMatcher(trustedProxyCidrs);

  const checkRateLimit = (c: Context, bucket: string) => {
    const decision = allowRequest(clientKey(c, bucket, trustProxy, isTrustedProxy));
    if (!decision.allowed) {
      if (decision.retryAfterSec) c.header("Retry-After", String(decision.retryAfterSec));
      return c.json({ error: "too many requests" }, 429);
    }
    return null;
  };

  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
    c.header("Vary", "Cookie, Authorization");
  });

  const applyRefreshedCookie = (c: Context, auth: AuthResult) => {
    if (auth.ok && auth.refreshedCookie) {
      c.header(
        "Set-Cookie",
        formatSessionCookie(auth.refreshedCookie.token, auth.refreshedCookie.maxAgeSeconds, secure),
        { append: true },
      );
    }
  };

  app.get("/me", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
    applyRefreshedCookie(c, auth);
    const body: AuthMeResponse = auth.ok
      ? {
          authenticated: true,
          oidcEnabled,
          ...(auth.user ? { user: auth.user } : {}),
          ...(auth.sessionId ? { sessionId: auth.sessionId } : {}),
        }
      : { authenticated: false, oidcEnabled };
    return c.json(body);
  });

  app.get("/login", async (c) => {
    if (!oidc || !client || !authStore || !txKey) {
      return c.json({ error: "OIDC authentication is not configured" }, 404);
    }
    const limited = checkRateLimit(c, "login");
    if (limited) return limited;

    const rawRedirectUri = c.req.query("redirectUri");
    const redirectUri = validateMobileRedirectUri(rawRedirectUri, oidc.mobileRedirectSchemes);
    if (rawRedirectUri && !redirectUri) {
      return c.json({ error: "unsupported mobile redirectUri" }, 400);
    }
    const rawCodeChallenge = c.req.query("codeChallenge");
    let clientCodeChallenge: string | undefined;
    if (rawCodeChallenge !== undefined && rawCodeChallenge !== "") {
      if (!redirectUri || !PKCE_CHALLENGE_RE.test(rawCodeChallenge)) {
        return c.json({ error: "invalid codeChallenge" }, 400);
      }
      clientCodeChallenge = rawCodeChallenge;
    }
    const returnTo = sanitizeReturnTo(c.req.query("returnTo"));
    const state = crypto.randomBytes(24).toString("base64url");
    const nonce = crypto.randomBytes(24).toString("base64url");
    const { codeVerifier, codeChallenge } = createPkcePair();

    const tx: OidcTransaction = {
      state,
      nonce,
      codeVerifier,
      returnTo,
      ...(redirectUri ? { redirectUri } : {}),
      ...(clientCodeChallenge ? { clientCodeChallenge } : {}),
      exp: now() + TX_TTL_SECONDS * 1000,
    };

    const authUrl = await upstream(() =>
      client.buildAuthorizationUrl({
        redirectUri: callbackUrl(oidc),
        state,
        nonce,
        codeChallenge,
      }),
    );

    c.header(
      "Set-Cookie",
      formatCookie(txCookieName, signTransaction(tx, txKey), {
        maxAge: TX_TTL_SECONDS,
        path: "/",
        secure,
      }),
    );
    return c.redirect(authUrl, 302);
  });

  app.get("/callback", async (c) => {
    if (!oidc || !client || !authStore || !txKey) {
      return c.json({ error: "OIDC authentication is not configured" }, 404);
    }
    const limited = checkRateLimit(c, "callback");
    if (limited) return limited;

    const clearTx = formatCookie(txCookieName, "", {
      maxAge: 0,
      path: "/",
      secure,
    });
    c.header("Set-Cookie", clearTx, { append: true });

    const cookies = parseCookieHeader(c.req.header("cookie"));
    const tx = verifyTransaction(cookies.get(txCookieName), txKey, now());
    const fail = (code: string) => redirectWithError(c, code, tx?.redirectUri);

    const oidcError = c.req.query("error");
    if (oidcError) {
      log.warn(`OIDC provider returned error: ${oidcError}`);
      return fail(oidcError);
    }

    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!tx || !code || !state || !timingSafeEqualString(state, tx.state)) {
      log.warn("OIDC callback failed state/transaction verification");
      return fail("invalid_state");
    }

    try {
      const identity = await client.exchangeCode({
        code,
        codeVerifier: tx.codeVerifier,
        redirectUri: callbackUrl(oidc),
        expectedNonce: tx.nonce,
      });

      const user = await authStore.upsertUserFromOidc(identity);
      if (user.disabledAt) {
        log.warn(`rejected sign-in for disabled user ${user.id}`);
        return fail("account_disabled");
      }
      onUserSignedIn?.(identity.groups);

      const deviceName = describeDevice(c.req.header("user-agent") ?? null);

      if (tx.redirectUri) {
        const handoffCode = await authStore.createHandoffCode({
          userId: user.id,
          deviceName,
          codeChallenge: tx.clientCodeChallenge,
          ttlMs: HANDOFF_TTL_MS,
        });
        const target = new URL(tx.redirectUri);
        target.searchParams.set("code", handoffCode);
        return c.redirect(target.toString(), 302);
      }

      const ttlMs = sessionTtlMs(oidc);
      const session = await authStore.createSession({
        userId: user.id,
        kind: "cookie",
        deviceName,
        ttlMs,
      });

      c.header("Set-Cookie", formatSessionCookie(session.token, Math.floor(ttlMs / 1000), secure), {
        append: true,
      });
      return c.redirect(tx.returnTo, 302);
    } catch (err) {
      log.warn(`OIDC callback failed: ${errorMessage(err)}`);
      return fail("auth_failed");
    }
  });

  app.post("/exchange", async (c) => {
    if (!oidc || !authStore) {
      return c.json({ error: "OIDC authentication is not configured" }, 404);
    }
    const limited = checkRateLimit(c, "exchange");
    if (limited) return limited;

    const body = await readBody(c, exchangeSchema);
    const consumed = await authStore.consumeHandoffCode(body.code, body.codeVerifier);
    if (!consumed) {
      return c.json({ error: "invalid or expired handoff code" }, 401);
    }
    const ttlMs = sessionTtlMs(oidc);
    const session = await authStore.createSession({
      userId: consumed.user.id,
      kind: "bearer",
      deviceName:
        body.deviceName ??
        consumed.deviceName ??
        describeDevice(c.req.header("user-agent") ?? null),
      ttlMs,
    });
    return c.json({
      token: session.token,
      sessionId: session.sessionId,
      expiresAt: session.expiresAt.toISOString(),
      user: consumed.user,
    });
  });

  app.post("/logout", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
    if (
      auth.ok &&
      (auth.method === "cookie" || auth.method === "dev") &&
      !checkCookieCsrf(c.req.raw, oidc)
    ) {
      return c.json({ error: "csrf check failed" }, 403);
    }

    if (authStore) {
      const cookies = parseCookieHeader(c.req.header("cookie"));
      const cookieToken = cookies.get(sessCookieName);
      if (cookieToken) await authStore.revokeSessionByToken(cookieToken);

      const bearerToken = parseBearerToken(c.req.header("authorization"));
      if (bearerToken) await authStore.revokeSessionByToken(bearerToken);
    }

    clearSessionCookie(c, secure);
    return c.json({ ok: true });
  });

  app.get("/sessions", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) return c.json({ error: "unauthorized" }, 401);
    applyRefreshedCookie(c, auth);
    if (!authStore || !auth.user) return c.json({ sessions: [] });
    const sessions = await authStore.listUserSessions(auth.user.id, auth.sessionId);
    return c.json({ sessions });
  });

  app.delete("/sessions/:id", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) return c.json({ error: "unauthorized" }, 401);
    if ((auth.method === "cookie" || auth.method === "dev") && !checkCookieCsrf(c.req.raw, oidc)) {
      return c.json({ error: "csrf check failed" }, 403);
    }
    if (!authStore || !auth.user) return c.json({ error: "not found" }, 404);
    const id = c.req.param("id");
    const revoked = await authStore.revokeSessionById(id, auth.user.id);
    if (!revoked) return c.json({ error: "not found" }, 404);
    if (id === auth.sessionId) clearSessionCookie(c, secure);
    else applyRefreshedCookie(c, auth);
    return c.json({ ok: true });
  });

  return app;
}
