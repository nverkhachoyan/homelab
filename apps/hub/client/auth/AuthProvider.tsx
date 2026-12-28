import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AuthUser } from "../../server/types.js";
import { authApi } from "../api";
import { resetSources } from "../lib/pollSource";
import { unregisterPush } from "./push";
import { clearSession, loadSession, saveHubUrl, signsOutOffline } from "./session";
import { type SignInOutcome, signIn } from "./signIn";

export type AuthState =
  | { status: "checking" }
  | { status: "signed-out"; oidcEnabled: boolean; unreachable: boolean }
  | { status: "signed-in"; oidcEnabled: boolean; user?: AuthUser };

export interface Auth {
  state: AuthState;
  /** Asks the hub again who is signed in. */
  verify(): Promise<void>;
  signIn(hubUrl: string): Promise<SignInOutcome>;
  signOut(): Promise<void>;
  /** For when the hub has already ended this session. */
  forgetSession(): Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "checking" });
  // Answers that arrive after a newer sign-in or sign-out are out of date.
  const turn = useRef(0);

  const verify = useCallback(async () => {
    turn.current += 1;
    const current = turn.current;
    try {
      const { authenticated, oidcEnabled, user } = await authApi.getMe();
      if (current !== turn.current) return;
      if (authenticated) {
        setState({ status: "signed-in", oidcEnabled, user });
        return;
      }
      await clearSession();
      if (current !== turn.current) return;
      resetSources();
      setState({ status: "signed-out", oidcEnabled, unreachable: false });
    } catch {
      if (current !== turn.current) return;
      setState((prev) =>
        prev.status === "signed-in"
          ? prev
          : { status: "signed-out", oidcEnabled: false, unreachable: true },
      );
    }
  }, []);

  useEffect(() => {
    void loadSession().then(verify);
  }, [verify]);

  const forgetSession = useCallback(async () => {
    turn.current += 1;
    await clearSession();
    resetSources();
    setState((prev) => ({
      status: "signed-out",
      oidcEnabled: prev.status === "signed-in" ? prev.oidcEnabled : true,
      unreachable: false,
    }));
  }, []);

  const startSignIn = useCallback(
    async (hubUrl: string) => {
      turn.current += 1;
      await saveHubUrl(hubUrl);
      const outcome = await signIn();
      if (outcome === "signed-in") await verify();
      return outcome;
    },
    [verify],
  );

  const signOut = useCallback(async () => {
    await unregisterPush();
    try {
      await authApi.logout();
    } catch (err) {
      if (!signsOutOffline) throw err;
      console.warn("could not end the session on the hub", err);
    }
    await forgetSession();
  }, [forgetSession]);

  const auth = useMemo<Auth>(
    () => ({ state, verify, signIn: startSignIn, signOut, forgetSession }),
    [state, verify, startSignIn, signOut, forgetSession],
  );
  return <AuthContext value={auth}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth only works inside AuthProvider");
  return auth;
}
