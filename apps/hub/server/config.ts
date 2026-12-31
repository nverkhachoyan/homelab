import fs from "node:fs";
import net from "node:net";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

export const AUTH_SCOPES = ["notify", "mcp", "read", "control", "admin"] as const;
export type AuthScope = (typeof AUTH_SCOPES)[number];
export const TRUST_PROXY_MODES = ["none", "forwarded", "cloudflare"] as const;
export type TrustProxyMode = (typeof TRUST_PROXY_MODES)[number];
export const DEFAULT_SESSION_TTL_DAYS = 60;

export interface ParsedCidr {
  address: string;
  prefix?: number;
  family: "ipv4" | "ipv6";
}

export function parseCidrEntry(raw: string): ParsedCidr | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split("/");
  if (parts.length > 2) return null;
  const [address, prefixRaw] = parts;
  const version = net.isIP(address);
  if (version === 0) return null;
  const family = version === 4 ? "ipv4" : "ipv6";
  if (prefixRaw === undefined) return { address, family };
  if (!/^\d+$/.test(prefixRaw)) return null;
  const prefix = Number(prefixRaw);
  const maxPrefix = family === "ipv4" ? 32 : 128;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) return null;
  return { address, prefix, family };
}

const cidrSchema = z
  .string()
  .trim()
  .refine((value) => parseCidrEntry(value) !== null, {
    message: "must be a valid IP address or CIDR block",
  });

const tokenEntrySchema = z.strictObject({
  token: z.string().min(1),
  scopes: z.array(z.enum(AUTH_SCOPES)).min(1),
});

export const DEFAULT_RETENTION = {
  activityDays: 90,
  notificationsDays: 90,
  thermostatEventsDays: 365,
  solarSamplesDays: 30,
} as const;

const retentionSchema = z.strictObject({
  activityDays: z.number().int().min(1).default(DEFAULT_RETENTION.activityDays),
  notificationsDays: z.number().int().min(1).default(DEFAULT_RETENTION.notificationsDays),
  thermostatEventsDays: z.number().int().min(1).default(DEFAULT_RETENTION.thermostatEventsDays),
  solarSamplesDays: z.number().int().min(1).default(DEFAULT_RETENTION.solarSamplesDays),
});

const databaseSchema = z.strictObject({
  url: z.string().min(1),
  retention: retentionSchema.default({ ...DEFAULT_RETENTION }),
});

const oidcSchema = z.strictObject({
  issuer: z.url(),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  publicUrl: z.url(),
  adminGroup: z.string().min(1).default("admin"),
  sessionTtlDays: z.number().int().min(1).max(365).default(DEFAULT_SESSION_TTL_DAYS),
  maxSessionTtlDays: z.number().int().min(1).max(730).optional(),
  mobileRedirectSchemes: z.array(z.string().regex(/^[a-z][a-z0-9+.-]*$/i)).default(["hub"]),
  apiUrl: z.url().optional(),
  apiKey: z.string().min(1).optional(),
});

const configSchema = z
  .strictObject({
    title: z.string().default("Homelab Hub"),
    port: z.number().default(8080),
    dataDir: z.string().default("/data"),
    apiToken: z.string().min(1).optional(),
    tokens: z.record(z.string().min(1), tokenEntrySchema).optional(),
    /** Not used any more. Still accepted, so that an old hub.yaml does not keep the hub from starting. */
    quietHours: z.unknown().optional(),
    links: z.array(z.strictObject({ label: z.string(), url: z.url() })).default([]),
    mqtt: z
      .strictObject({
        url: z.string(),
        clientId: z.string().min(1).optional(),
        username: z.string().optional(),
        password: z.string().optional(),
      })
      .optional(),
    cloudflareAccess: z.strictObject({ teamDomain: z.string(), audience: z.string() }).optional(),
    trustProxy: z.enum(TRUST_PROXY_MODES).default("none"),
    trustedProxyCidrs: z.array(cidrSchema).default([]),
    database: databaseSchema.optional(),
    oidc: oidcSchema.optional(),
  })
  .refine(
    (config) =>
      Boolean(
        config.apiToken || (config.tokens && Object.keys(config.tokens).length) || config.oidc,
      ),
    { message: "configure apiToken, tokens, or oidc" },
  )
  .refine((config) => !config.oidc || Boolean(config.database), {
    message: "configure database when oidc is enabled",
  });

export type HubConfig = z.output<typeof configSchema>;
export type OidcConfig = z.output<typeof oidcSchema>;
export type RetentionConfig = z.output<typeof retentionSchema>;

export interface LoadedConfig {
  hub: HubConfig;
  plugins: Record<string, unknown>;
}

export function fillSecrets(value: unknown, env: NodeJS.ProcessEnv = process.env): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{(\w+)\}/g, (_match, name: string) => {
      const secret = env[name]?.trim();
      if (!secret) throw new Error(`Environment variable ${name} is not set`);
      return secret;
    });
  }
  if (Array.isArray(value)) return value.map((item) => fillSecrets(item, env));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, fillSecrets(item, env)]),
    );
  }
  return value;
}

export function parseSettings<Schema extends z.ZodType>(
  schema: Schema,
  settings: unknown,
): z.output<Schema> {
  const result = schema.safeParse(fillSecrets(settings));
  if (!result.success) throw new Error(`Invalid settings: ${z.prettifyError(result.error)}`);
  return result.data;
}

export function parseConfig(text: string): LoadedConfig {
  const { plugins, ...hub } = (parseYaml(text) ?? {}) as Record<string, unknown>;
  return {
    hub: parseSettings(configSchema, hub),
    plugins: (plugins ?? {}) as Record<string, unknown>,
  };
}

export function loadConfig(file: string): LoadedConfig {
  return parseConfig(fs.readFileSync(file, "utf8"));
}
