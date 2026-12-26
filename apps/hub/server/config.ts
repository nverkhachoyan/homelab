import fs from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

export const AUTH_SCOPES = ["notify", "mcp", "read", "admin"] as const;
export type AuthScope = (typeof AUTH_SCOPES)[number];

const tokenEntrySchema = z.strictObject({
  token: z.string().min(1),
  scopes: z.array(z.enum(AUTH_SCOPES)).min(1),
});

const pushSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("ntfy"),
    url: z.url(),
    token: z.string().min(1).optional(),
    title: z.string().default("Homelab Hub"),
  }),
  z.strictObject({
    type: z.literal("webhook"),
    url: z.url(),
    token: z.string().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
]);

const configSchema = z
  .strictObject({
    title: z.string().default("Homelab Hub"),
    port: z.number().default(8080),
    dataDir: z.string().default("/data"),
    apiToken: z.string().min(1).optional(),
    tokens: z.record(z.string().min(1), tokenEntrySchema).optional(),
    quietHours: z
      .string()
      .regex(/^(\d{1,2}-\d{1,2})?$/, 'must look like "22-8", or be empty')
      .default(""),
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
    push: pushSchema.optional(),
  })
  .refine(
    (config) => Boolean(config.apiToken || (config.tokens && Object.keys(config.tokens).length)),
    { message: "configure apiToken or at least one token under tokens" },
  );

export type HubConfig = z.output<typeof configSchema>;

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
