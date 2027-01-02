import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useAuth } from "../auth/AuthProvider";
import { usePushNotifications } from "../auth/push";
import { HubStatusProvider } from "../hooks/useHubStatus";
import { RefreshProvider } from "../hooks/usePolling";
import { useTheme } from "../theme";
import { GateUnlockModal } from "./GateUnlockModal";
import { LoginScreen } from "./LoginScreen";

function PushNotifications() {
  usePushNotifications();
  return null;
}

/** Polling and live updates start in here, so never before sign-in. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const { state } = useAuth();

  if (state.status === "checking") {
    return (
      <View
        role="status"
        aria-label="Loading"
        style={[styles.loading, { backgroundColor: colors.bg }]}
      >
        <ActivityIndicator color={colors.muted} />
      </View>
    );
  }
  if (state.status === "signed-out") {
    return <LoginScreen oidcEnabled={state.oidcEnabled} unreachable={state.unreachable} />;
  }
  return (
    <RefreshProvider>
      <PushNotifications />
      <HubStatusProvider>
        {children}
        <GateUnlockModal />
      </HubStatusProvider>
    </RefreshProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
});
