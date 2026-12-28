import { makeRedirectUri } from "expo-auth-session";
import Constants from "expo-constants";
import { openAuthSessionAsync } from "expo-web-browser";
import { authApi } from "../api";
import { describeAuthError, parseAuthCallback } from "../lib/auth";
import { ApiError } from "../lib/http";
import { getHubUrl, saveToken } from "./session";

export type SignInOutcome = "signed-in" | "canceled" | "redirecting";

export const initialAuthError: string | null = null;

async function askHub() {
  try {
    return await authApi.getMe();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new Error(`Could not reach ${getHubUrl()}. Check the address and your connection.`);
  }
}

export async function signIn(): Promise<SignInOutcome> {
  const me = await askHub();
  if (me.authenticated) return "signed-in";
  if (!me.oidcEnabled) throw new Error(`${getHubUrl()} does not offer passkey sign-in.`);

  const redirectUri = makeRedirectUri({ scheme: "hub", path: "auth/callback" });
  const result = await openAuthSessionAsync(
    `${getHubUrl()}/api/auth/login?redirectUri=${encodeURIComponent(redirectUri)}`,
    redirectUri,
  );
  if (result.type !== "success") return "canceled";

  const { code, authError } = parseAuthCallback(result.url);
  if (authError === "access_denied") return "canceled";
  if (!code) throw new Error(describeAuthError(authError ?? "auth_failed"));

  const { token } = await authApi.exchange(code, Constants.deviceName?.trim().slice(0, 120));
  await saveToken(token);
  return "signed-in";
}
