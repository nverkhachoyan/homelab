import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  type AuthScope,
  DEFAULT_SESSION_TTL_DAYS,
  type HubConfig,
  type OidcConfig,
} from "./config.js";
import type { AuthStore, ValidatedSession } from "./db/auth-store.js";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { AuthUser, UserRole } from "./types.js";

const log = createLogger("auth");

export const SESSION_COOKIE_NAME = "hub_session";
const ADMIN_SCOPES: readonly AuthScope[] = ["admin"];
const MEMBER_SCOPES: readonly AuthScope[] = ["read", "control", "notify"];
const BEARER_HEADER_RE = /^bearer\s+(.+)$/i;

export type AuthMethod = "token" | "cookie" | "bearer-session" | "cloudflare" | "dev";

export interface AuthResult {
  ok: boolean;
  email?: string;
  user?: AuthUser;
  scopes?: readonly AuthScope[];
  method?: AuthMethod;
  sessionId?: string;
}

export function sessionTtlMs(oidc?: Pick<OidcConfig, "sessionTtlDays">): number {
  return (oidc?.sessionTtlDays ?? DEFAULT_SESSION_TTL_DAYS) * 24 * 60 * 60_000;
}

export function scopesForRole(role: UserRole): readonly AuthScope[] {
  return role === "admin" ? ADMIN_SCOPES : MEMBER_SCOPES;
}

export function hasScope(scopes: readonly AuthScope[] | undefined, required: AuthScope): boolean {
  return Boolean(scopes && (scopes.includes("admin") || scopes.includes(required)));
}

export function parseBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = BEARER_HEADER_RE.exec(header.trim());
  const token = match?.[1]?.trim();
  return token || null;
}

export function parseCookieHeader(header: string | null | undefined): Map<string, string> {
  const result = new Map<string, string>();
  if (!header) return result;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) result.set(key, val);
  }
  return result;
}

/** Constant-time string equality using fixed-length digests so expected length is not leaked. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a).digest();
  const digestB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/** Protects cookie-authenticated unsafe requests against cross-site request forgery. */
export function checkCookieCsrf(req: Request, oidc?: Pick<OidcConfig, "publicUrl">): boolean {
  const allowedOrigins = new Set<string>();
  if (oidc?.publicUrl) {
    try {
      allowedOrigins.add(new URL(oidc.publicUrl).origin);
    } catch {
      // ignore invalid URL
    }
  } else {
    try {
      allowedOrigins.add(new URL(req.url).origin);
    } catch {
      // ignore invalid URL
    }
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    const proto = req.headers.get("x-forwarded-proto") ?? "https";
    if (host) {
      allowedOrigins.add(`${proto}://${host}`);
    }
  }

  const origin = req.headers.get("origin");
  if (origin) {
    return allowedOrigins.has(origin);
  }

  const fetchSite = req.headers.get("sec-fetch-site");
  return fetchSite === "same-origin";
}

function sessionToAuthResult(
  session: ValidatedSession,
  method: "cookie" | "bearer-session",
): AuthResult {
  return {
    ok: true,
    email: session.user.email,
    user: session.user,
    scopes: scopesForRole(session.user.role),
    method,
    sessionId: session.sessionId,
  };
}

export function createAuthenticator(
  {
    apiToken,
    tokens,
    cloudflareAccess,
    oidc,
  }: Pick<HubConfig, "apiToken" | "tokens" | "cloudflareAccess" | "oidc">,
  authStore?: AuthStore,
) {
  const configuredTokens: Array<{ token: string; scopes: readonly AuthScope[] }> = [];
  if (apiToken) configuredTokens.push({ token: apiToken, scopes: ADMIN_SCOPES });
  if (tokens) {
    for (const entry of Object.values(tokens)) {
      configuredTokens.push({ token: entry.token, scopes: entry.scopes });
    }
  }

  const issuer = `https://${cloudflareAccess?.teamDomain}`;
  const jwks = cloudflareAccess && createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  const slidingTtlMs = sessionTtlMs(oidc);

  return async function authenticate(headers: Headers): Promise<AuthResult> {
    const authHeader = headers.get("authorization");
    if (authHeader && /^bearer\b/i.test(authHeader.trim())) {
      const candidate = parseBearerToken(authHeader);
      if (candidate) {
        const matched = new Set<AuthScope>();
        let found = false;
        for (const entry of configuredTokens) {
          if (timingSafeEqualString(candidate, entry.token)) {
            found = true;
            for (const scope of entry.scopes) matched.add(scope);
          }
        }
        if (found) {
          return { ok: true, scopes: [...matched], method: "token" };
        }
        if (authStore) {
          const session = await authStore.validateSession(candidate, {
            kind: "bearer",
            slidingTtlMs,
          });
          if (session) return sessionToAuthResult(session, "bearer-session");
        }
      }
      // Do not fall through to ambient cookies, Cloudflare Access, or dev bypass on an explicit invalid Bearer token.
      return { ok: false };
    }

    if (authStore) {
      const cookies = parseCookieHeader(headers.get("cookie"));
      const cookieToken = cookies.get(SESSION_COOKIE_NAME);
      if (cookieToken) {
        const session = await authStore.validateSession(cookieToken, {
          kind: "cookie",
          slidingTtlMs,
        });
        if (session) return sessionToAuthResult(session, "cookie");
        // Reject revoked/expired/disabled OIDC sessions rather than falling through to Cloudflare Access.
        return { ok: false };
      }
    }

    if (jwks) {
      const assertion = headers.get("cf-access-jwt-assertion");
      if (assertion) {
        try {
          const { payload } = await jwtVerify(assertion, jwks, {
            issuer,
            audience: cloudflareAccess.audience,
          });
          const email =
            typeof payload.email === "string"
              ? payload.email
              : (headers.get("cf-access-authenticated-user-email") ?? undefined);
          return { ok: true, email, scopes: ADMIN_SCOPES, method: "cloudflare" };
        } catch (err) {
          log.warn(`invalid Cf-Access-Jwt-Assertion: ${errorMessage(err)}`);
        }
      }
    }

    if (process.env.NODE_ENV !== "production" && process.env.DEV_BYPASS_AUTH === "true") {
      return {
        ok: true,
        email: "dev@localhost",
        user: { id: "dev", email: "dev@localhost", name: "Developer", role: "admin" },
        scopes: ADMIN_SCOPES,
        method: "dev",
      };
    }

    return { ok: false };
  };
}
