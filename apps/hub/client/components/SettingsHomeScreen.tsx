import { router } from "expo-router";
import {
  BellRing,
  ChevronRight,
  ExternalLink,
  Laptop,
  LogOut,
  Monitor,
  Moon,
  Puzzle,
  RefreshCw,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  User,
  Users,
} from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import type {
  AccessRole,
  AdminOverviewResponse,
  AdminPluginSummary,
  AdminUserSummary,
  AuthSessionSummary,
  Tone,
} from "../../server/types.js";
import { useAuth } from "../auth/AuthProvider";
import { useAdminOverview } from "../hooks/useAdmin";
import { useHover } from "../hooks/useHover";
import { useLayout } from "../hooks/useLayout";
import { useSections } from "../hooks/useSections";
import { useSessions } from "../hooks/useSessions";
import { groupPlugins, summarizePluginRow, summarizeRole } from "../lib/admin";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { findPluginLabel, findPluginSection, findPluginUi } from "../plugin";
import { SECTIONS } from "../sections";
import { metrics, type ThemePreference, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";
import { Icon } from "./Icon";
import { ErrorNotice } from "./Notice";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsPage } from "./SettingsLayout";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";
import { useToast } from "./Toast";

const APPEARANCES: ReadonlyArray<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

interface NavRowProps {
  title: string;
  detail?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress(): void;
}

function NavRow({ title, detail, leading, trailing, onPress }: NavRowProps) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      {...hoverProps}
      role="link"
      onPress={onPress}
      style={[
        styles.navRow,
        {
          backgroundColor: hovered ? colors.surfaceHover : colors.bg,
          borderColor: colors.border,
        },
      ]}
    >
      {leading}
      <View style={styles.navText}>
        <Text size={14} weight="500" numberOfLines={1}>
          {title}
        </Text>
        {detail && (
          <Text color="muted" size={12} numberOfLines={1}>
            {detail}
          </Text>
        )}
      </View>
      {trailing}
      <Icon icon={ChevronRight} size={16} color={colors.muted} />
    </Pressable>
  );
}

function StatusDot({ tone }: { tone: Tone }) {
  const { colors } = useTheme();
  return <View aria-hidden style={[styles.dot, { backgroundColor: colors[tone] }]} />;
}

function SessionRow({
  session,
  busy,
  onRevoke,
}: {
  session: AuthSessionSummary;
  busy: boolean;
  onRevoke(): void;
}) {
  const { colors } = useTheme();
  const icon = session.kind === "bearer" ? Smartphone : Laptop;
  const name = session.deviceName ?? "Browser";
  return (
    <View style={[styles.session, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <Icon icon={icon} size={16} color={colors.muted} />
      <View style={styles.navText}>
        <Text size={13.5} weight="500" numberOfLines={1}>
          {name}
        </Text>
        <Text color="muted" size={12}>
          {session.current ? "This device · " : ""}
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

function AccountCard() {
  const { state, signOut } = useAuth();
  const { status } = useSections();
  const { colors, preference, setPreference } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const signedIn = state.status === "signed-in" ? state : null;
  const user = status?.user ?? signedIn?.user;
  const isAdmin = status?.capabilities?.admin ?? user?.role === "admin";
  const { sessions, busyId, revoke } = useSessions(setError);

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
    <Card icon={User} title="Account & App">
      {user && (
        <View style={styles.profileRow}>
          <View style={styles.navText}>
            <Text size={15} weight="600" numberOfLines={1}>
              {user.name}
            </Text>
            {user.email && (
              <Text color="muted" size={12.5} numberOfLines={1}>
                {user.email}
              </Text>
            )}
          </View>
          <Badge tone={isAdmin ? "ok" : "muted"}>{isAdmin ? "Admin" : "Member"}</Badge>
        </View>
      )}

      {user && (
        <NavRow
          title="Phone alerts"
          detail="Choose which notifications reach your phones"
          leading={<Icon icon={BellRing} size={17} color={colors.accent} />}
          onPress={() => router.push("/settings/alerts")}
        />
      )}

      <View style={styles.field}>
        <Text color="muted" size={11.5} weight="500">
          Appearance
        </Text>
        <SegmentedControl
          label="Appearance"
          options={APPEARANCES}
          value={preference}
          onChange={setPreference}
        />
      </View>

      {error && <ErrorNotice>{error}</ErrorNotice>}

      {signedIn?.oidcEnabled && (
        <View style={styles.field}>
          <Text color="muted" size={11.5} weight="500">
            Active devices
          </Text>
          {!sessions?.length && (
            <Text color="muted" size={13}>
              {sessions ? "No active sessions" : "Loading devices…"}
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
          <View style={styles.actions}>
            <Button icon={LogOut} loading={signingOut} onPress={() => void handleSignOut()}>
              {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </View>
        </View>
      )}
    </Card>
  );
}

function PluginsCard({ overview }: { overview: AdminOverviewResponse }) {
  const { colors } = useTheme();
  const byId = new Map<string, AdminPluginSummary>(
    overview.pluginDetails.map((detail) => [detail.id, detail]),
  );
  const groups = groupPlugins(overview.plugins, findPluginSection);

  return (
    <Card icon={Puzzle} title="Plugins">
      <Text color="muted" size={13}>
        Configure access, visibility, alerts, voice announcements, and activity logging per plugin.
      </Text>
      {groups.map(({ section, ids }) => (
        <View key={section} style={styles.group}>
          <Text color="muted" size={11.5} weight="500">
            {SECTIONS.find(({ id }) => id === section)?.label ?? section}
          </Text>
          {ids.map((id) => {
            const ui = findPluginUi(id);
            const detail = byId.get(id);
            const tone: Tone | null = detail?.error
              ? "err"
              : detail && detail.activeAlerts > 0 && !detail.settings.muteAlerts
                ? "warn"
                : null;
            return (
              <NavRow
                key={id}
                title={findPluginLabel(id)}
                detail={
                  detail
                    ? summarizePluginRow(detail, overview.roles, overview.userOverrides)
                    : undefined
                }
                leading={ui && <Icon icon={ui.icon} size={17} color={colors.muted} />}
                trailing={tone ? <StatusDot tone={tone} /> : undefined}
                onPress={() => router.push(`/settings/plugins/${encodeURIComponent(id)}`)}
              />
            );
          })}
        </View>
      ))}
    </Card>
  );
}

function RolesCard({
  overview,
  syncing,
  onSync,
  onOpenIssuer,
}: {
  overview: AdminOverviewResponse;
  syncing: boolean;
  onSync(): void;
  onOpenIssuer(url: string): void;
}) {
  const { colors } = useTheme();
  const memberCount = (role: AccessRole) => {
    if (role.id === "default") {
      const known = new Set(overview.roles.filter((r) => r.source === "oidc").map((r) => r.id));
      return overview.users.filter(
        (u) => u.role !== "admin" && !u.groups.some((group) => known.has(group)),
      ).length;
    }
    return overview.users.filter((u) => u.role !== "admin" && u.groups.includes(role.id)).length;
  };

  return (
    <Card
      icon={Shield}
      title="Roles"
      action={
        <View style={styles.headerActions}>
          {overview.pocketIdSyncEnabled && (
            <Button size="sm" icon={RefreshCw} spinning={syncing} onPress={onSync}>
              Sync
            </Button>
          )}
          {overview.oidcIssuer && (
            <Button
              size="sm"
              icon={ExternalLink}
              onPress={() => onOpenIssuer(overview.oidcIssuer ?? "")}
            >
              Pocket ID
            </Button>
          )}
        </View>
      }
    >
      <Text color="muted" size={13}>
        Roles come from Pocket ID groups. Add groups in Pocket ID and configure their hub access
        here.
      </Text>
      <View style={[styles.staticRow, { backgroundColor: colors.bg, borderColor: colors.border }]}>
        <View style={styles.navText}>
          <Text size={14} weight="500">
            Admin
          </Text>
          <Text color="muted" size={12}>
            Full access · Pocket ID admin group
          </Text>
        </View>
        <Badge tone="ok">Always full</Badge>
      </View>
      {overview.roles.map((role) => {
        const count = memberCount(role);
        const detail = [
          summarizeRole(role),
          role.source === "builtin" ? "Fallback for ungrouped members" : "Pocket ID group",
          count > 0 && `${count} ${count === 1 ? "person" : "people"}`,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <NavRow
            key={role.id}
            title={role.name}
            detail={detail}
            onPress={() => router.push(`/settings/roles/${encodeURIComponent(role.id)}`)}
          />
        );
      })}
    </Card>
  );
}

function PeopleCard({
  overview,
  currentUserId,
  onOpenIssuer,
}: {
  overview: AdminOverviewResponse;
  currentUserId?: string;
  onOpenIssuer(url: string): void;
}) {
  const describeUser = (user: AdminUserSummary) => {
    const overrides = overview.userOverrides[user.id];
    const overrideCount = Object.keys(overrides?.plugins ?? {}).length;
    const parts = [
      user.role === "admin"
        ? "Admin"
        : user.groups.length > 0
          ? user.groups.join(", ")
          : "Default role",
      overrideCount > 0 && `${overrideCount} ${overrideCount === 1 ? "override" : "overrides"}`,
      `${user.activeSessionCount} ${user.activeSessionCount === 1 ? "device" : "devices"}`,
      user.lastSeenAt && `Active ${formatTimeAgo(user.lastSeenAt)}`,
    ];
    return parts.filter(Boolean).join(" · ");
  };

  return (
    <Card
      icon={Users}
      title={`People (${overview.users.length})`}
      action={
        overview.oidcIssuer && (
          <Button
            size="sm"
            icon={ExternalLink}
            onPress={() => onOpenIssuer(overview.oidcIssuer ?? "")}
          >
            Pocket ID
          </Button>
        )
      }
    >
      <Text color="muted" size={13}>
        Invite people and assign Pocket ID groups in Pocket ID. Tap a person to manage overrides or
        devices.
      </Text>
      {overview.users.length === 0 && (
        <Text color="muted" size={13}>
          No users have signed in yet.
        </Text>
      )}
      {overview.users.map((user) => (
        <NavRow
          key={user.id}
          title={user.id === currentUserId ? `${user.name} (You)` : user.name}
          detail={describeUser(user)}
          trailing={
            user.disabledAt ? (
              <Badge tone="err">Disabled</Badge>
            ) : (
              <Badge tone={user.role === "admin" ? "ok" : "muted"}>
                {user.role === "admin" ? "Admin" : "Member"}
              </Badge>
            )
          }
          onPress={() => router.push(`/settings/users/${encodeURIComponent(user.id)}`)}
        />
      ))}
    </Card>
  );
}

export function SettingsHomeScreen() {
  const { isWide, gap } = useLayout();
  const { status } = useSections();
  const { state } = useAuth();
  const showToast = useToast();
  const user = status?.user ?? (state.status === "signed-in" ? state.user : undefined);
  const isAdmin = Boolean(status?.capabilities?.admin ?? user?.role === "admin");
  const { overview, error, syncing, load, syncGroups } = useAdminOverview(isAdmin);

  const openIssuer = (url: string) => {
    if (!url) return;
    Linking.openURL(url).catch((err: unknown) =>
      showToast("err", errorMessage(err, "Could not open Pocket ID")),
    );
  };

  return (
    <SettingsPage title="Settings">
      <View style={[{ gap }, isWide && styles.columns]}>
        <View style={[{ gap }, isWide && styles.mainColumn]}>
          {isAdmin &&
            (overview ? (
              <PluginsCard overview={overview} />
            ) : (
              <Card icon={Puzzle} title="Plugins" error={error}>
                {error ? (
                  <Button icon={RefreshCw} onPress={() => void load()}>
                    Try again
                  </Button>
                ) : (
                  <CardSkeleton rows={5} />
                )}
              </Card>
            ))}
          {!isAdmin && <AccountCard />}
        </View>

        {isAdmin && (
          <View style={[{ gap }, isWide && styles.sideColumn]}>
            {overview && (
              <>
                <RolesCard
                  overview={overview}
                  syncing={syncing}
                  onSync={() => void syncGroups()}
                  onOpenIssuer={openIssuer}
                />
                <PeopleCard
                  overview={overview}
                  currentUserId={user?.id}
                  onOpenIssuer={openIssuer}
                />
              </>
            )}
            <AccountCard />
          </View>
        )}
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "flex-start" },
  mainColumn: { flex: 1.25, minWidth: 0 },
  sideColumn: { flex: 1, minWidth: 0 },
  group: { gap: 8 },
  field: { gap: 8 },
  profileRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: metrics.touchTarget,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  staticRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  navText: { flex: 1, minWidth: 0, gap: 2 },
  dot: { width: 8, height: 8, borderRadius: 999 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  session: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingLeft: 12,
    paddingRight: 6,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
});
