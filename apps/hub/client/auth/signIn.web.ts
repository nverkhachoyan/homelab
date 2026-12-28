import { describeAuthError, returnPath } from "../lib/auth";

export type SignInOutcome = "signed-in" | "canceled" | "redirecting";

// Read before the router redirects "/" and drops the query.
const errorCode = new URLSearchParams(window.location.search).get("authError");

export const initialAuthError = errorCode ? describeAuthError(errorCode) : null;

export async function signIn(): Promise<SignInOutcome> {
  const returnTo = encodeURIComponent(returnPath(window.location));
  window.location.assign(`/api/auth/login?returnTo=${returnTo}`);
  return "redirecting";
}
