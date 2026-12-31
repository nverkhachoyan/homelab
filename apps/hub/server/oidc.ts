import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { OidcConfig } from "./config.js";
import type { UserRole } from "./types.js";

const DISCOVERY_TIMEOUT_MS = 10_000;

interface DiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

export interface VerifiedOidcIdentity {
  sub: string;
  email?: string;
  name: string;
  role: UserRole;
  groups: string[];
}

export interface OidcClient {
  buildAuthorizationUrl(params: {
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
  }): Promise<string>;
  exchangeCode(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    expectedNonce: string;
  }): Promise<VerifiedOidcIdentity>;
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

function normalizeGroups(claim: unknown): string[] {
  if (!Array.isArray(claim)) return [];
  return claim.filter((item): item is string => typeof item === "string");
}

function pickDisplayName(payload: Record<string, unknown>, sub: string): string {
  for (const key of ["name", "preferred_username", "email"]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return sub;
}

function assertAllowedProtocol(endpoint: string, allowedProtocols: ReadonlySet<string>): URL {
  const parsed = new URL(endpoint);
  if (!allowedProtocols.has(parsed.protocol)) {
    throw new Error(`OIDC discovery endpoint has disallowed protocol: ${parsed.protocol}`);
  }
  return parsed;
}

export function createOidcClient(config: OidcConfig, fetchImpl: typeof fetch = fetch): OidcClient {
  const normalizedIssuer = config.issuer.replace(/\/+$/, "");
  const issuerProtocol = new URL(normalizedIssuer).protocol;
  const allowedProtocols = new Set(issuerProtocol === "http:" ? ["https:", "http:"] : ["https:"]);
  const discoveryUrl = `${normalizedIssuer}/.well-known/openid-configuration`;
  let cached: Promise<{
    doc: DiscoveryDocument;
    jwks: ReturnType<typeof createRemoteJWKSet>;
  }> | null = null;

  function loadDiscovery() {
    if (!cached) {
      cached = (async () => {
        const res = await fetchImpl(discoveryUrl, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
        });
        if (!res.ok) {
          throw new Error(`OIDC discovery failed (HTTP ${res.status})`);
        }
        const doc = (await res.json()) as Partial<DiscoveryDocument>;
        if (!doc.issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
          throw new Error("OIDC discovery document is missing required endpoints");
        }
        if (doc.issuer.replace(/\/+$/, "") !== normalizedIssuer) {
          throw new Error("OIDC discovery document issuer does not match configured issuer");
        }
        assertAllowedProtocol(doc.authorization_endpoint, allowedProtocols);
        assertAllowedProtocol(doc.token_endpoint, allowedProtocols);
        const jwksUrl = assertAllowedProtocol(doc.jwks_uri, allowedProtocols);
        const complete = doc as DiscoveryDocument;
        return {
          doc: complete,
          jwks: createRemoteJWKSet(jwksUrl),
        };
      })().catch((err) => {
        cached = null;
        throw err;
      });
    }
    return cached;
  }

  return {
    async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
      const { doc } = await loadDiscovery();
      const url = new URL(doc.authorization_endpoint);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", config.clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", "openid profile email groups");
      url.searchParams.set("state", state);
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      return url.toString();
    },

    async exchangeCode({ code, codeVerifier, redirectUri, expectedNonce }) {
      const { doc, jwks } = await loadDiscovery();
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      });
      const res = await fetchImpl(doc.token_endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(`OIDC token exchange failed (HTTP ${res.status})`);
      }
      const tokenResponse = (await res.json()) as { id_token?: unknown };
      if (typeof tokenResponse.id_token !== "string" || !tokenResponse.id_token) {
        throw new Error("OIDC token response did not include an id_token");
      }

      const { payload } = await jwtVerify(tokenResponse.id_token, jwks, {
        issuer: doc.issuer,
        audience: config.clientId,
      });

      if (payload.nonce !== expectedNonce) {
        throw new Error("OIDC id_token nonce mismatch");
      }
      if (typeof payload.sub !== "string" || !payload.sub) {
        throw new Error("OIDC id_token missing sub claim");
      }

      const email =
        typeof payload.email === "string" && payload.email.trim()
          ? payload.email.trim()
          : undefined;
      const groups = normalizeGroups(payload.groups);
      const role: UserRole = groups.includes(config.adminGroup) ? "admin" : "member";

      return {
        sub: payload.sub,
        ...(email ? { email } : {}),
        name: pickDisplayName(payload as Record<string, unknown>, payload.sub),
        role,
        groups,
      };
    },
  };
}
