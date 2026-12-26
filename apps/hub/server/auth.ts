import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AuthScope, HubConfig } from "./config.js";

const ADMIN_SCOPES: readonly AuthScope[] = ["admin"];

export interface AuthResult {
  ok: boolean;
  email?: string;
  scopes?: readonly AuthScope[];
}

export function hasScope(scopes: readonly AuthScope[] | undefined, required: AuthScope): boolean {
  return Boolean(scopes && (scopes.includes("admin") || scopes.includes(required)));
}

function tokenMatches(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAuthenticator({
  apiToken,
  tokens,
  cloudflareAccess,
}: Pick<HubConfig, "apiToken" | "tokens" | "cloudflareAccess">) {
  const configuredTokens: Array<{ token: string; scopes: readonly AuthScope[] }> = [];
  if (apiToken) configuredTokens.push({ token: apiToken, scopes: ADMIN_SCOPES });
  if (tokens) {
    for (const entry of Object.values(tokens)) {
      configuredTokens.push({ token: entry.token, scopes: entry.scopes });
    }
  }

  const issuer = `https://${cloudflareAccess?.teamDomain}`;
  const jwks = cloudflareAccess && createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));

  return async function authenticate(headers: Headers): Promise<AuthResult> {
    const authHeader = headers.get("authorization") ?? "";
    if (authHeader.startsWith("Bearer ")) {
      const candidate = authHeader.slice(7);
      if (candidate) {
        const matched = new Set<AuthScope>();
        let found = false;
        for (const entry of configuredTokens) {
          if (tokenMatches(candidate, entry.token)) {
            found = true;
            for (const scope of entry.scopes) matched.add(scope);
          }
        }
        if (found) {
          return { ok: true, scopes: [...matched] };
        }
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
          return { ok: true, email, scopes: ADMIN_SCOPES };
        } catch (err) {
          console.warn(
            "[auth] invalid Cf-Access-Jwt-Assertion:",
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }

    if (process.env.NODE_ENV !== "production" && process.env.DEV_BYPASS_AUTH === "true") {
      return { ok: true, email: "dev@localhost", scopes: ADMIN_SCOPES };
    }

    return { ok: false };
  };
}
