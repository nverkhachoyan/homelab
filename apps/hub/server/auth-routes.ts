import crypto from "node:crypto";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import {
  type AuthResult,
  checkCookieCsrf,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  sessionTtlMs,
} from "./auth.js";
import type { OidcConfig } from "./config.js";
import type { AuthStore } from "./db/auth-store.js";
import { errorMessage } from "./errors.js";
import { readBody } from "./http.js";
import { createLogger } from "./logger.js";
import { createOidcClient, createPkcePair, type OidcClient } from "./oidc.js";
import type { AuthMeResponse } from "./types.js";

const log = createLogger("auth");
const TX_COOKIE_NAME = "hub_oidc_tx";
const TX_HKDF_INFO = "homelab-hub:oidc-tx-cookie:v1";
const TX_TTL_SECONDS = 600;
const HANDOFF_TTL_MS = 60_000;
const DEFAULT_RATE_LIMIT = { max: 30, windowMs: 60_000 };

interface OidcTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  redirectUri?: string;
  exp: number;
}

const exchangeSchema = z.object({
  code: z.string().min(1),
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
  now?: () => number;
}

export function deriveTxSigningKey(clientSecret: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", clientSecret, "", TX_HKDF_INFO, 32));
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

  return function allow(key: string): boolean {
    const nowMs = now();
    // Periodically evict expired entries to keep memory bounded.
    if (buckets.size > 1000) {
      for (const [k, entry] of buckets) {
        if (entry.resetAt <= nowMs) buckets.delete(k);
      }
    }
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      buckets.set(key, { count: 1, resetAt: nowMs + config.windowMs });
      return true;
    }
    if (existing.count >= config.max) return false;
    existing.count += 1;
    return true;
  };
}

function clientKey(c: Context, bucket: string): string {
  const cfIp = c.req.header("cf-connecting-ip")?.trim();
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = cfIp || forwarded || "local";
  return `${bucket}:${ip}`;
}

function sanitizeReturnTo(raw: string | undefined): string {
  if (!raw || raw.length > 512) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}

function validateMobileRedirectUri(
  raw: string | undefined,
  allowedSchemes: readonly string[],
): string | undefined {
  if (!raw) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (!allowedSchemes.some((allowed) => allowed.toLowerCase() === scheme)) return undefined;
  return parsed.toString();
}

export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\/|CriOS\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : /Expo|CFNetwork|okhttp/i.test(userAgent)
            ? "Mobile App"
            : "Browser";
  const os = /iPhone/.test(userAgent)
    ? "iPhone"
    : /iPad/.test(userAgent)
      ? "iPad"
      : /Android/.test(userAgent)
        ? "Android"
        : /Macintosh|Mac OS X/.test(userAgent)
          ? "macOS"
          : /Windows/.test(userAgent)
            ? "Windows"
            : /Linux/.test(userAgent)
              ? "Linux"
              : null;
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

function isSecureOrigin(oidc?: OidcConfig): boolean {
  return Boolean(oidc?.publicUrl.startsWith("https://"));
}

function callbackUrl(oidc: OidcConfig): string {
  return `${oidc.publicUrl.replace(/\/+$/, "")}/api/auth/callback`;
}

function redirectWithError(c: Context, code: string, mobileRedirectUri?: string) {
  if (!mobileRedirectUri) return c.redirect(`/?authError=${encodeURIComponent(code)}`, 302);
  const target = new URL(mobileRedirectUri);
  target.searchParams.set("authError", code);
  return c.redirect(target.toString(), 302);
}

export function createAuthRoutes({
  oidc,
  oidcClient,
  authStore,
  onUserSignedIn,
  authenticate,
  rateLimit = DEFAULT_RATE_LIMIT,
  now = Date.now,
}: AuthRoutesOptions) {
  const app = new Hono();
  const oidcEnabled = Boolean(oidc && authStore);
  const client = oidc ? (oidcClient ?? createOidcClient(oidc)) : undefined;
  const txKey = oidc ? deriveTxSigningKey(oidc.clientSecret) : undefined;
  const secure = isSecureOrigin(oidc);
  const allowRequest = createRateLimiter(rateLimit, now);

  app.get("/me", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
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
    if (!allowRequest(clientKey(c, "login"))) {
      return c.json({ error: "too many requests" }, 429);
    }
    const rawRedirectUri = c.req.query("redirectUri");
    const redirectUri = validateMobileRedirectUri(rawRedirectUri, oidc.mobileRedirectSchemes);
    if (rawRedirectUri && !redirectUri) {
      return c.json({ error: "unsupported mobile redirectUri" }, 400);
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
      exp: now() + TX_TTL_SECONDS * 1000,
    };

    const authUrl = await client.buildAuthorizationUrl({
      redirectUri: callbackUrl(oidc),
      state,
      nonce,
      codeChallenge,
    });

    c.header(
      "Set-Cookie",
      formatCookie(TX_COOKIE_NAME, signTransaction(tx, txKey), {
        maxAge: TX_TTL_SECONDS,
        path: "/api/auth",
        secure,
      }),
    );
    return c.redirect(authUrl, 302);
  });

  app.get("/callback", async (c) => {
    if (!oidc || !client || !authStore || !txKey) {
      return c.json({ error: "OIDC authentication is not configured" }, 404);
    }
    const clearTx = formatCookie(TX_COOKIE_NAME, "", {
      maxAge: 0,
      path: "/api/auth",
      secure,
    });
    c.header("Set-Cookie", clearTx, { append: true });

    const cookies = parseCookieHeader(c.req.header("cookie"));
    const tx = verifyTransaction(cookies.get(TX_COOKIE_NAME), txKey, now());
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
      onUserSignedIn?.(identity.groups);
      if (user.disabledAt) {
        log.warn(`rejected sign-in for disabled user ${user.id}`);
        return fail("account_disabled");
      }

      const deviceName = describeDevice(c.req.header("user-agent") ?? null);

      if (tx.redirectUri) {
        const handoffCode = await authStore.createHandoffCode({
          userId: user.id,
          deviceName,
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

      c.header(
        "Set-Cookie",
        formatCookie(SESSION_COOKIE_NAME, session.token, {
          maxAge: Math.floor(ttlMs / 1000),
          path: "/",
          secure,
        }),
        { append: true },
      );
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
    if (!allowRequest(clientKey(c, "exchange"))) {
      return c.json({ error: "too many requests" }, 429);
    }
    const body = await readBody(c, exchangeSchema);
    const consumed = await authStore.consumeHandoffCode(body.code);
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
    if (auth.ok && auth.method === "cookie" && !checkCookieCsrf(c.req.raw, oidc)) {
      return c.json({ error: "csrf check failed" }, 403);
    }

    if (authStore) {
      const cookies = parseCookieHeader(c.req.header("cookie"));
      const cookieToken = cookies.get(SESSION_COOKIE_NAME);
      if (cookieToken) await authStore.revokeSessionByToken(cookieToken);

      const authHeader = c.req.header("authorization") ?? "";
      if (authHeader.startsWith("Bearer ")) {
        await authStore.revokeSessionByToken(authHeader.slice(7));
      }
    }

    c.header(
      "Set-Cookie",
      formatCookie(SESSION_COOKIE_NAME, "", {
        maxAge: 0,
        path: "/",
        secure,
      }),
    );
    return c.json({ ok: true });
  });

  app.get("/sessions", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) return c.json({ error: "unauthorized" }, 401);
    if (!authStore || !auth.user) return c.json({ sessions: [] });
    const sessions = await authStore.listUserSessions(auth.user.id, auth.sessionId);
    return c.json({ sessions });
  });

  app.delete("/sessions/:id", async (c) => {
    const auth = await authenticate(c.req.raw.headers);
    if (!auth.ok) return c.json({ error: "unauthorized" }, 401);
    if (auth.method === "cookie" && !checkCookieCsrf(c.req.raw, oidc)) {
      return c.json({ error: "csrf check failed" }, 403);
    }
    if (!authStore || !auth.user) return c.json({ error: "not found" }, 404);
    const id = c.req.param("id");
    const revoked = await authStore.revokeSessionById(id, auth.user.id);
    if (!revoked) return c.json({ error: "not found" }, 404);
    if (id === auth.sessionId) {
      c.header(
        "Set-Cookie",
        formatCookie(SESSION_COOKIE_NAME, "", {
          maxAge: 0,
          path: "/",
          secure,
        }),
      );
    }
    return c.json({ ok: true });
  });

  return app;
}
