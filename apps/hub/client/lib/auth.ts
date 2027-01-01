export const DEFAULT_HUB_URL = "https://hub.nverk.me";

const AUTH_ERRORS: Record<string, string> = {
  invalid_state: "Your sign-in attempt expired. Please try again.",
  account_disabled: "This account has been disabled. Ask an admin for access.",
  auth_failed: "Sign-in could not be completed. Please try again.",
  access_denied: "Sign-in was canceled.",
};

export function describeAuthError(code: string): string {
  return AUTH_ERRORS[code] ?? `Sign-in failed (${code}).`;
}

export function normalizeHubUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!/^https?:\/\/[^/?#]/i.test(trimmed)) return null;
  try {
    const { protocol, host, pathname, username, search, hash } = new URL(trimmed);
    if (username || search || hash) return null;
    return `${protocol}//${host}${pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export interface AuthCallback {
  code: string | null;
  authError: string | null;
}

export function parseAuthCallback(url: string): AuthCallback {
  const query = url.split("#")[0].split("?")[1] ?? "";
  const params = new URLSearchParams(query);
  return { code: params.get("code"), authError: params.get("authError") };
}

export function returnPath({
  pathname,
  search,
  hash,
}: Pick<Location, "pathname" | "search" | "hash">): string {
  const params = new URLSearchParams(search);
  params.delete("authError");
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

export interface SavedToken {
  hubUrl: string;
  token: string;
}

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Encodes raw bytes as unpadded base64url (RFC 4648 §5) for PKCE verifiers. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let output = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64URL_ALPHABET[(triplet >> 18) & 0x3f];
    output += BASE64URL_ALPHABET[(triplet >> 12) & 0x3f];
    if (i + 1 < bytes.length) output += BASE64URL_ALPHABET[(triplet >> 6) & 0x3f];
    if (i + 2 < bytes.length) output += BASE64URL_ALPHABET[triplet & 0x3f];
  }
  return output;
}

/** Converts standard Base64 (e.g. from expo-crypto SHA-256) to unpadded base64url. */
export function base64ToBase64Url(base64: string): string {
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A token is only ever sent to the hub that issued it. */
export function tokenForHub(saved: string | null, hubUrl: string): string | null {
  if (!saved) return null;
  try {
    const parsed = JSON.parse(saved) as Partial<SavedToken> | null;
    return parsed?.hubUrl === hubUrl && typeof parsed.token === "string" ? parsed.token : null;
  } catch {
    return null;
  }
}
