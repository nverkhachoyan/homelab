/**
 * Short-lived signed tokens for preview images in push notifications. A token names one recipient
 * and what they may see, and is fetched by code that holds no session.
 */
import crypto from "node:crypto";
import { z } from "zod";
import { timingSafeEqualString } from "./auth.js";

const PUSH_PREVIEW_HKDF_INFO = "homelab-hub:push-preview-url:v1";

export const DEFAULT_PUSH_PREVIEW_TTL_MS = 10 * 60_000;

export interface PushPreviewTokenPayload {
  plugin: string;
  userId: string;
  eventId?: string;
  camera?: string;
  label?: string;
  /** Milliseconds since the epoch. The token is refused from this moment on. */
  exp: number;
}

const text = z.string().min(1);

const payloadSchema: z.ZodType<PushPreviewTokenPayload> = z.strictObject({
  plugin: text,
  userId: text,
  eventId: text.optional(),
  camera: text.optional(),
  label: text.optional(),
  exp: z.number(),
});

export function derivePushPreviewKey(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret, "", PUSH_PREVIEW_HKDF_INFO, 32));
}

function signature(encoded: string, key: Buffer): string {
  return crypto.createHmac("sha256", key).update(encoded).digest("base64url");
}

/** Throws on a payload or lifetime that `verifyPushPreviewToken` could not accept. */
export function signPushPreviewToken(
  payload: Omit<PushPreviewTokenPayload, "exp">,
  key: Buffer,
  options: { ttlMs?: number; nowMs?: number } = {},
): string {
  const ttlMs = options.ttlMs ?? DEFAULT_PUSH_PREVIEW_TTL_MS;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new RangeError("push preview token lifetime must be a positive number");
  }
  const parsed = payloadSchema.parse({ ...payload, exp: (options.nowMs ?? Date.now()) + ttlMs });
  // JSON leaves out optional fields that are undefined.
  const encoded = Buffer.from(JSON.stringify(parsed), "utf8").toString("base64url");
  return `${encoded}.${signature(encoded, key)}`;
}

export function verifyPushPreviewToken(
  token: string | undefined,
  key: Buffer,
  nowMs: number = Date.now(),
): PushPreviewTokenPayload | null {
  if (!token) return null;
  const [encoded, sig, ...rest] = token.split(".");
  if (!encoded || !sig || rest.length > 0) return null;
  if (!timingSafeEqualString(sig, signature(encoded, key))) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    const parsed = payloadSchema.safeParse(json);
    return parsed.success && nowMs < parsed.data.exp ? parsed.data : null;
  } catch {
    return null;
  }
}
