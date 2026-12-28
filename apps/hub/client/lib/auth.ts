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
