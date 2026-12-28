import { Activity, KeyRound, RefreshCw } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Platform, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../auth/AuthProvider";
import { getHubUrl } from "../auth/session";
import { initialAuthError } from "../auth/signIn";
import { DEFAULT_HUB_URL, normalizeHubUrl } from "../lib/auth";
import { errorMessage } from "../lib/format";
import { metrics, useTheme } from "../theme";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { ErrorNotice } from "./Notice";
import { Text } from "./Text";

const IS_WEB = Platform.OS === "web";

interface HubUrlFieldProps {
  value: string;
  disabled: boolean;
  onChange(value: string): void;
  onSubmit(): void;
}

function HubUrlField({ value, disabled, onChange, onSubmit }: HubUrlFieldProps) {
  const { colors } = useTheme();
  const [editing, setEditing] = useState(false);

  if (!editing) {
    return (
      <View style={[styles.hub, styles.hubSummary, { borderColor: colors.border }]}>
        <View style={styles.hubText}>
          <Text color="muted" size={11.5}>
            Hub address
          </Text>
          <Text color="textSecondary" size={13} numberOfLines={1}>
            {value}
          </Text>
        </View>
        <Button
          variant="ghost"
          label="Change hub address"
          disabled={disabled}
          onPress={() => setEditing(true)}
        >
          Change
        </Button>
      </View>
    );
  }
  return (
    <View style={[styles.hub, { borderColor: colors.border }]}>
      <Text color="muted" size={11.5}>
        Hub address
      </Text>
      <TextInput
        aria-label="Hub address"
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        editable={!disabled}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        inputMode="url"
        returnKeyType="go"
        placeholder={DEFAULT_HUB_URL}
        placeholderTextColor={colors.muted}
        style={[
          styles.input,
          { color: colors.text, backgroundColor: colors.bg, borderColor: colors.borderStrong },
        ]}
      />
    </View>
  );
}

interface LoginScreenProps {
  oidcEnabled: boolean;
  unreachable: boolean;
}

export function LoginScreen({ oidcEnabled, unreachable }: LoginScreenProps) {
  const { colors } = useTheme();
  const { verify, signIn } = useAuth();
  const insets = useSafeAreaInsets();
  const [hubUrl, setHubUrl] = useState(getHubUrl);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialAuthError);

  useEffect(() => {
    if (IS_WEB) document.title = "Homelab Hub";
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, "Sign-in could not be completed. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const startSignIn = () =>
    run(async () => {
      const target = IS_WEB ? "" : normalizeHubUrl(hubUrl);
      if (target === null) {
        throw new Error("Enter an address that starts with https:// or http://.");
      }
      setHubUrl(target);
      if ((await signIn(target)) === "canceled") setNotice("Sign-in was canceled.");
    });

  const shownError =
    error ?? (unreachable && !busy ? "The hub could not be reached. Check your connection." : null);
  // The app only learns what a hub offers once it has asked the address in the field.
  const canSignIn = oidcEnabled || !IS_WEB;

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[
        styles.screen,
        { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 },
      ]}
    >
      <View
        role="main"
        aria-label="Sign in"
        style={[
          styles.card,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            boxShadow: Platform.OS === "ios" ? undefined : colors.shadowFloat,
          },
        ]}
      >
        <View style={styles.brand}>
          <View style={[styles.logo, { backgroundColor: colors.accentStrong }]}>
            <Icon icon={Activity} size={20} color="#ffffff" />
          </View>
          <View style={styles.brandText}>
            <Text role="heading" aria-level={1} size={18} weight="600">
              Homelab Hub
            </Text>
            <Text color="muted" size={12}>
              Home dashboard & automation
            </Text>
          </View>
        </View>

        {shownError && <ErrorNotice>{shownError}</ErrorNotice>}
        {notice && (
          <Text role="status" color="muted" size={13}>
            {notice}
          </Text>
        )}

        {canSignIn ? (
          <>
            <Text color="textSecondary" size={13.5}>
              Sign in with your passkey to continue.
            </Text>
            <Button
              variant="primary"
              icon={KeyRound}
              loading={busy}
              onPress={() => void startSignIn()}
            >
              {busy ? "Signing in…" : "Sign in with Passkey"}
            </Button>
          </>
        ) : unreachable ? (
          <Button icon={RefreshCw} loading={busy} onPress={() => void run(verify)}>
            Try again
          </Button>
        ) : (
          <Text color="textSecondary" size={13.5}>
            Authentication is required to access this hub. Sign in through your configured access
            gateway or provide a valid API token.
          </Text>
        )}

        {!IS_WEB && (
          <HubUrlField
            value={hubUrl}
            disabled={busy}
            onChange={setHubUrl}
            onSubmit={() => void startSignIn()}
          />
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  card: {
    width: "100%",
    maxWidth: 380,
    gap: 16,
    padding: 24,
    borderWidth: Platform.OS === "ios" ? 0 : 1,
    borderRadius: Platform.OS === "ios" ? metrics.radius : 14,
    borderCurve: "continuous",
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 12 },
  brandText: { flexShrink: 1, gap: 2 },
  logo: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  hub: { gap: 6, paddingTop: 14, borderTopWidth: 1 },
  hubSummary: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  hubText: { flexShrink: 1, gap: 2 },
  input: {
    minHeight: metrics.touchTarget,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
    fontSize: 16,
  },
});
