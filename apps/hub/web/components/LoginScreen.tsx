import { Activity, KeyRound } from "lucide-react";

interface LoginScreenProps {
  oidcEnabled: boolean;
}

const AUTH_ERRORS: Record<string, string> = {
  invalid_state: "Your sign-in attempt expired. Please try again.",
  account_disabled: "This account has been disabled. Ask an admin for access.",
  auth_failed: "Sign-in could not be completed. Please try again.",
  access_denied: "Sign-in was canceled.",
};

export function LoginScreen({ oidcEnabled }: LoginScreenProps) {
  const params = new URLSearchParams(window.location.search);
  const errorCode = params.get("authError");
  const errorMessage = errorCode
    ? (AUTH_ERRORS[errorCode] ?? `Sign-in failed (${errorCode}).`)
    : null;

  const returnTo = `${window.location.pathname}${window.location.hash}`;
  const loginHref = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <main className="login-shell">
      <section className="login-card" aria-label="Sign in">
        <div className="login-brand">
          <span className="logo">
            <Activity size={18} />
          </span>
          <div>
            <h1>Homelab Hub</h1>
            <p className="login-sub">Home dashboard &amp; automation</p>
          </div>
        </div>

        {errorMessage && (
          <p className="login-error" role="alert">
            {errorMessage}
          </p>
        )}

        {oidcEnabled ? (
          <>
            <p className="login-copy">Sign in with your passkey to continue.</p>
            <a href={loginHref} className="btn-primary login-btn">
              <KeyRound size={16} />
              Sign in with Passkey
            </a>
          </>
        ) : (
          <p className="login-copy">
            Authentication is required to access this hub. Sign in through your configured access
            gateway or provide a valid API token.
          </p>
        )}
      </section>
    </main>
  );
}
