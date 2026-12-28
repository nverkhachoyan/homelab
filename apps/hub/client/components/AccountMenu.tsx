import { router } from "expo-router";
import {
  ChevronRight,
  Laptop,
  LogOut,
  Shield,
  Smartphone,
  Trash2,
  User,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AuthSessionSummary, AuthUser } from "../../server/types.js";
import { authApi } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { useHover } from "../hooks/useHover";
import { useLayout } from "../hooks/useLayout";
import { withAlpha } from "../lib/color";
import { errorMessage, formatTimeAgo, initialsFor } from "../lib/format";
import { sectionHref } from "../sections";
import { metrics, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { ErrorNotice } from "./Notice";
import { Text } from "./Text";

interface SessionRowProps {
  session: AuthSessionSummary;
  busy: boolean;
  onRevoke(): void;
}

function SessionRow({ session, busy, onRevoke }: SessionRowProps) {
  const { colors } = useTheme();
  const Icon = session.kind === "bearer" ? Smartphone : Laptop;
  const name = session.deviceName ?? "Browser";
  return (
    <View style={[styles.session, { backgroundColor: colors.surface2 }]}>
      <Icon size={16} color={colors.muted} />
      <View style={styles.identity}>
        <Text size={13} weight="500" numberOfLines={1}>
          {name}
        </Text>
        <Text color="muted" size={11.5}>
          {session.current && (
            <Text color="accent" size={11.5} weight="500">
              This device ·{" "}
            </Text>
          )}
          Active {formatTimeAgo(session.lastSeenAt)}
        </Text>
      </View>
      <Button
        variant="ghost"
        icon={Trash2}
        label={session.current ? "Sign out this device" : `Revoke ${name}`}
        loading={busy}
        onPress={onRevoke}
      />
    </View>
  );
}

function ActiveDevices({ onError }: { onError(message: string | null): void }) {
  const { forgetSession } = useAuth();
  const [sessions, setSessions] = useState<AuthSessionSummary[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    authApi
      .listSessions()
      .then((res) => {
        if (active) setSessions(res.sessions);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setSessions([]);
        onError(errorMessage(err, "Could not load your devices"));
      });
    return () => {
      active = false;
    };
  }, [onError]);

  const revoke = async (session: AuthSessionSummary) => {
    setBusyId(session.id);
    onError(null);
    try {
      await authApi.revokeSession(session.id);
      if (session.current) {
        await forgetSession();
        return;
      }
      setSessions((prev) => prev?.filter(({ id }) => id !== session.id) ?? null);
    } catch (err) {
      onError(errorMessage(err, "Could not revoke session"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={styles.devices}>
      <Text color="muted" size={11.5} weight="500">
        Active devices
      </Text>
      {!sessions?.length && (
        <Text color="muted" size={13}>
          {sessions ? "No active sessions" : "Loading sessions…"}
        </Text>
      )}
      {sessions?.map((session) => (
        <SessionRow
          key={session.id}
          session={session}
          busy={busyId === session.id}
          onRevoke={() => void revoke(session)}
        />
      ))}
    </View>
  );
}

interface AccountMenuProps {
  user: AuthUser;
  oidcEnabled: boolean;
}

function AccountPanel({ user, oidcEnabled, onClose }: AccountMenuProps & { onClose(): void }) {
  const { colors } = useTheme();
  const { signOut } = useAuth();
  const { hovered, hoverProps } = useHover();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = user.role === "admin";

  const handleSignOut = async () => {
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(errorMessage(err, "Could not sign out"));
      setSigningOut(false);
    }
  };

  return (
    <>
      <View style={styles.head}>
        <View style={styles.identity}>
          <Text size={15} weight="600" numberOfLines={1}>
            {user.name}
          </Text>
          {user.email && (
            <Text color="muted" size={12.5} numberOfLines={1}>
              {user.email}
            </Text>
          )}
        </View>
        <Badge tone={isAdmin ? "ok" : "muted"}>{isAdmin ? "Admin" : "Family"}</Badge>
      </View>

      {isAdmin && (
        <Pressable
          {...hoverProps}
          role="link"
          onPress={() => {
            onClose();
            router.navigate(sectionHref("admin"));
          }}
          style={[
            styles.admin,
            { backgroundColor: hovered ? withAlpha(colors.accent, 0.2) : colors.accentSoft },
          ]}
        >
          <Shield size={16} color={colors.accent} />
          <Text color="accent" size={13.5} weight="500" style={styles.identity}>
            Admin & family access
          </Text>
          <ChevronRight size={16} color={colors.accent} />
        </Pressable>
      )}

      {error && <ErrorNotice>{error}</ErrorNotice>}

      {oidcEnabled && (
        <>
          <ScrollView
            style={[styles.scroll, { borderColor: colors.border }]}
            contentContainerStyle={styles.scrollContent}
          >
            <ActiveDevices onError={setError} />
          </ScrollView>
          <Button icon={LogOut} loading={signingOut} onPress={() => void handleSignOut()}>
            {signingOut ? "Signing out…" : "Sign out"}
          </Button>
        </>
      )}
    </>
  );
}

export function AccountMenu({ user, oidcEnabled }: AccountMenuProps) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const insets = useSafeAreaInsets();
  const { hovered, hoverProps } = useHover();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const initials = initialsFor(user.name);

  return (
    <>
      <Pressable
        {...hoverProps}
        role="button"
        aria-label={`Account and devices for ${user.name}`}
        aria-expanded={open}
        hitSlop={isWide ? 6 : 0}
        onPress={() => setOpen(true)}
        style={isWide ? styles.trigger : styles.touchTrigger}
      >
        <View
          style={[
            styles.avatar,
            {
              backgroundColor: hovered ? withAlpha(colors.accent, 0.24) : colors.accentSoft,
              borderColor: withAlpha(colors.accent, 0.35),
            },
          ]}
        >
          {initials ? (
            <Text color="accent" size={12} weight="600" maxFontSizeMultiplier={1.2}>
              {initials}
            </Text>
          ) : (
            <User size={16} color={colors.accent} />
          )}
        </View>
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType={isWide ? "fade" : "slide"}
        statusBarTranslucent
        navigationBarTranslucent
        supportedOrientations={["portrait", "landscape"]}
        onRequestClose={close}
      >
        <View style={[styles.overlay, isWide ? styles.overlayWide : styles.overlayPhone]}>
          <Pressable
            role="button"
            aria-label="Close account menu"
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
          <View
            role="dialog"
            aria-modal
            aria-label="Account"
            style={[
              styles.panel,
              isWide
                ? [styles.popover, { marginTop: insets.top + 52, marginRight: insets.right + 24 }]
                : [styles.sheet, { paddingBottom: insets.bottom + 18 }],
              {
                backgroundColor: colors.surface,
                borderColor: colors.borderStrong,
                boxShadow: colors.shadowFloat,
              },
            ]}
          >
            <AccountPanel user={user} oidcEnabled={oidcEnabled} onClose={close} />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  touchTrigger: {
    width: metrics.touchTarget,
    height: metrics.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  overlay: { flex: 1 },
  overlayWide: { alignItems: "flex-end" },
  overlayPhone: { justifyContent: "flex-end", backgroundColor: "rgba(0, 0, 0, 0.5)" },
  panel: { gap: 14, borderWidth: 1 },
  popover: { width: 340, maxHeight: "80%", padding: 16, borderRadius: metrics.radius },
  sheet: {
    width: "100%",
    maxWidth: 560,
    maxHeight: "85%",
    alignSelf: "center",
    padding: 18,
    borderBottomWidth: 0,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
  },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  admin: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: metrics.touchTarget,
    paddingHorizontal: 12,
    borderRadius: metrics.controlRadius,
  },
  scroll: { flexGrow: 0, flexShrink: 1, borderTopWidth: 1 },
  scrollContent: { paddingTop: 12 },
  devices: { gap: 8 },
  session: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: metrics.controlRadius,
  },
});
