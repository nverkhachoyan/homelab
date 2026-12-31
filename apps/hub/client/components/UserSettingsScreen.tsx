import { Redirect, useLocalSearchParams } from "expo-router";
import {
  ExternalLink,
  LogOut,
  RefreshCw,
  Shield,
  TriangleAlert,
  User,
  UserCheck,
  UserX,
} from "lucide-react-native";
import { Linking, StyleSheet, View } from "react-native";
import type { PluginAccessLevel, UserPermissionOverrides } from "../../server/types.js";
import { useAdminOverview, useUserActions } from "../hooks/useAdmin";
import { useHub } from "../hooks/useHub";
import { useLayout } from "../hooks/useLayout";
import { useSections } from "../hooks/useSections";
import { accessLevelLabel, groupPlugins, resolveInheritedPluginLevel } from "../lib/admin";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { findPluginLabel, findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { metrics, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsPage } from "./SettingsLayout";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";
import { useToast } from "./Toast";

type PluginOverrideChoice = "inherit" | PluginAccessLevel;
type BoolOverrideChoice = "inherit" | "on" | "off";

const PLUGIN_CHOICES: ReadonlyArray<{ value: PluginOverrideChoice; label: string }> = [
  { value: "inherit", label: "Role" },
  { value: "none", label: "Off" },
  { value: "read", label: "View" },
  { value: "control", label: "Control" },
];

const BOOL_CHOICES: ReadonlyArray<{ value: BoolOverrideChoice; label: string }> = [
  { value: "inherit", label: "Role" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

function toBoolChoice(value: boolean | undefined): BoolOverrideChoice {
  if (value === undefined) return "inherit";
  return value ? "on" : "off";
}

function fromBoolChoice(choice: BoolOverrideChoice): boolean | undefined {
  if (choice === "inherit") return undefined;
  return choice === "on";
}

export function UserSettingsScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const userId = typeof rawId === "string" ? decodeURIComponent(rawId) : "";
  const { colors } = useTheme();
  const { isWide, gap } = useLayout();
  const { user: currentUser } = useHub();
  const { status } = useSections();
  const showToast = useToast();
  const isAdmin = status?.capabilities?.admin;
  const { overview, error, saving, load, saveUserOverrides } = useAdminOverview(isAdmin !== false);
  const { busyId, toggleDisabled, signOutDevices } = useUserActions(load);

  if (status && !isAdmin) return <Redirect href="/settings" />;

  if (!overview) {
    return (
      <SettingsPage title="Person" backHref="/settings">
        <Card icon={User} title="Person" error={error}>
          {error ? (
            <Button icon={RefreshCw} onPress={() => void load()}>
              Try again
            </Button>
          ) : (
            <CardSkeleton rows={4} />
          )}
        </Card>
      </SettingsPage>
    );
  }

  const user = overview.users.find((candidate) => candidate.id === userId);
  if (!user) {
    return (
      <SettingsPage title="Person not found" backHref="/settings">
        <Card icon={TriangleAlert} title="Person not found" tone="warn">
          <Text color="muted" size={13}>
            This user account could not be found.
          </Text>
        </Card>
      </SettingsPage>
    );
  }

  const isSelf = user.id === currentUser?.id;
  const isUserAdmin = user.role === "admin";
  const isDisabled = Boolean(user.disabledAt);
  const busy = busyId === user.id;
  const overrides: UserPermissionOverrides = overview.userOverrides[user.id] ?? {};
  const hasAnyOverride =
    Object.keys(overrides.plugins ?? {}).length > 0 ||
    overrides.showSystemSection !== undefined ||
    overrides.showActivity !== undefined ||
    overrides.allowSpeech !== undefined;

  const updateOverrides = (next: UserPermissionOverrides, message?: string) =>
    void saveUserOverrides(user.id, next, message);

  const setPluginChoice = (pluginId: string, choice: PluginOverrideChoice) => {
    const plugins = { ...overrides.plugins };
    if (choice === "inherit") delete plugins[pluginId];
    else plugins[pluginId] = choice;
    updateOverrides({ ...overrides, plugins });
  };

  const openIssuer = (url: string) => {
    Linking.openURL(url).catch((err: unknown) =>
      showToast("err", errorMessage(err, "Could not open Pocket ID")),
    );
  };

  return (
    <SettingsPage
      title={isSelf ? `${user.name} (You)` : user.name}
      subtitle={user.email}
      backHref="/settings"
      action={saving ? <Badge tone="muted">Saving…</Badge> : undefined}
    >
      <View style={[{ gap }, isWide && styles.columns]}>
        <View style={[{ gap }, isWide && styles.sideColumn]}>
          <Card
            icon={User}
            title="Account"
            action={
              overview.oidcIssuer && (
                <Button
                  size="sm"
                  icon={ExternalLink}
                  onPress={() => openIssuer(overview.oidcIssuer ?? "")}
                >
                  Pocket ID
                </Button>
              )
            }
          >
            <View style={styles.badges}>
              <Badge tone={isUserAdmin ? "ok" : "muted"}>{isUserAdmin ? "Admin" : "Member"}</Badge>
              {isDisabled && <Badge tone="err">Disabled</Badge>}
              {user.groups.map((group) => (
                <Badge key={group} tone="muted">
                  {group}
                </Badge>
              ))}
              {!isUserAdmin && user.groups.length === 0 && <Badge tone="muted">Default role</Badge>}
            </View>
            <Text color="muted" size={12.5}>
              {`${user.activeSessionCount} active ${user.activeSessionCount === 1 ? "device" : "devices"}`}
              {user.lastSeenAt && ` · Last active ${formatTimeAgo(user.lastSeenAt)}`}
            </Text>
            <Text color="muted" size={12.5}>
              Group membership is managed in Pocket ID.
            </Text>
            <View style={styles.actions}>
              <Button
                icon={LogOut}
                disabled={busy || user.activeSessionCount === 0}
                onPress={() => void signOutDevices(user)}
              >
                Sign out devices
              </Button>
              {!isSelf && (
                <Button
                  variant={isDisabled ? "secondary" : "danger"}
                  icon={isDisabled ? UserCheck : UserX}
                  disabled={busy}
                  onPress={() => void toggleDisabled(user)}
                >
                  {isDisabled ? "Re-enable" : "Disable"}
                </Button>
              )}
            </View>
          </Card>

          {!isUserAdmin && (
            <Card icon={Shield} title="Section Overrides">
              <Text color="muted" size={12.5}>
                Leave on Role to inherit from their Pocket ID groups.
              </Text>
              {(
                [
                  ["showSystemSection", "System page & alerts"],
                  ["showActivity", "Recent activity feed"],
                  ["allowSpeech", "Echo announcements"],
                ] as const
              ).map(([key, label]) => (
                <View
                  key={key}
                  style={[
                    styles.overrideRow,
                    { backgroundColor: colors.bg, borderColor: colors.border },
                  ]}
                >
                  <Text size={13.5} weight="500">
                    {label}
                  </Text>
                  <SegmentedControl
                    label={`${label} override`}
                    options={BOOL_CHOICES}
                    value={toBoolChoice(overrides[key])}
                    disabled={saving}
                    onChange={(choice) =>
                      updateOverrides({ ...overrides, [key]: fromBoolChoice(choice) })
                    }
                  />
                </View>
              ))}
            </Card>
          )}
        </View>

        <View style={[{ gap }, isWide && styles.mainColumn]}>
          <Card
            icon={Shield}
            title="Plugin Overrides"
            action={
              !isUserAdmin &&
              hasAnyOverride && (
                <Button
                  size="sm"
                  disabled={saving}
                  onPress={() => void saveUserOverrides(user.id, null, "Reset overrides")}
                >
                  Reset all
                </Button>
              )
            }
          >
            {isUserAdmin ? (
              <Text color="muted" size={13}>
                Admins always have full access to every plugin. Remove them from the Pocket ID admin
                group to restrict access.
              </Text>
            ) : (
              <>
                <Text color="muted" size={13}>
                  Override individual plugins for {user.name}. Choose Role to inherit from their
                  Pocket ID groups.
                </Text>
                {groupPlugins(overview.plugins, findPluginSection).map(({ section, ids }) => (
                  <View key={section} style={styles.group}>
                    <Text color="muted" size={11.5} weight="500">
                      {SECTIONS.find(({ id }) => id === section)?.label ?? section}
                    </Text>
                    {ids.map((pluginId) => {
                      const label = findPluginLabel(pluginId);
                      const inherited = resolveInheritedPluginLevel(
                        user.groups,
                        overview.roles,
                        pluginId,
                      );
                      const current: PluginOverrideChoice =
                        overrides.plugins?.[pluginId] ?? "inherit";
                      return (
                        <View
                          key={pluginId}
                          style={[
                            styles.overrideRow,
                            isWide && styles.overrideRowWide,
                            { backgroundColor: colors.bg, borderColor: colors.border },
                          ]}
                        >
                          <View style={styles.rowText}>
                            <Text size={13.5} weight="500">
                              {label}
                            </Text>
                            <Text color="muted" size={11.5}>
                              Role default: {accessLevelLabel(inherited)}
                            </Text>
                          </View>
                          <SegmentedControl
                            label={`${label} override`}
                            options={PLUGIN_CHOICES}
                            value={current}
                            disabled={saving}
                            onChange={(choice) => setPluginChoice(pluginId, choice)}
                          />
                        </View>
                      );
                    })}
                  </View>
                ))}
              </>
            )}
          </Card>
        </View>
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "flex-start" },
  mainColumn: { flex: 1.35, minWidth: 0 },
  sideColumn: { flex: 1, minWidth: 0 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  group: { gap: 8 },
  overrideRow: {
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  overrideRowWide: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: 120, gap: 2 },
});
