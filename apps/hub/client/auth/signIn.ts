import { makeRedirectUri } from "expo-auth-session";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { openAuthSessionAsync } from "expo-web-browser";
import { authApi } from "../api";
import {
  base64ToBase64Url,
  bytesToBase64Url,
  describeAuthError,
  parseAuthCallback,
} from "../lib/auth";
import { ApiError } from "../lib/http";
import { getHubUrl, saveToken } from "./session";

export type SignInOutcome = "signed-in" | "canceled" | "redirecting";

export const initialAuthError: string | null = null;

async function createPkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const bytes = await Crypto.getRandomBytesAsync(32);
  const codeVerifier = bytesToBase64Url(bytes);
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, codeVerifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  return { codeVerifier, codeChallenge: base64ToBase64Url(digest) };
}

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
  const { codeVerifier, codeChallenge } = await createPkcePair();
  const loginUrl =
    `${getHubUrl()}/api/auth/login` +
    `?redirectUri=${encodeURIComponent(redirectUri)}` +
    `&codeChallenge=${encodeURIComponent(codeChallenge)}`;
  const result = await openAuthSessionAsync(loginUrl, redirectUri);
  if (result.type !== "success") return "canceled";

  const { code, authError } = parseAuthCallback(result.url);
  if (authError === "access_denied") return "canceled";
  if (!code) throw new Error(describeAuthError(authError ?? "auth_failed"));

  const { token } = await authApi.exchange(
    code,
    Constants.deviceName?.trim().slice(0, 120),
    codeVerifier,
  );
  await saveToken(token);
  return "signed-in";
}
