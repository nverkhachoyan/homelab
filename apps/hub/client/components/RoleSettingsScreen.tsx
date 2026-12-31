import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Link2, RefreshCw, Shield, Trash2, TriangleAlert } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import type { MemberPermissions, PluginAccessLevel } from "../../server/types.js";
import { useAdminOverview } from "../hooks/useAdmin";
import { useLayout } from "../hooks/useLayout";
import { useSections } from "../hooks/useSections";
import {
  ACCESS_OPTIONS,
  type AccessPreset,
  groupPlugins,
  PRESETS,
  presetPermissions,
} from "../lib/admin";
import { findPluginLabel, findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { metrics, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";
import { SegmentedControl } from "./SegmentedControl";
import { SettingsPage } from "./SettingsLayout";
import { CardSkeleton } from "./Skeleton";
import { Switch } from "./Switch";
import { Text } from "./Text";

export function RoleSettingsScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const roleId = typeof rawId === "string" ? decodeURIComponent(rawId) : "";
  const { colors } = useTheme();
  const { isWide, gap } = useLayout();
  const { status } = useSections();
  const isAdmin = status?.capabilities?.admin;
  const { overview, error, saving, load, saveRole, deleteRole } = useAdminOverview(
    isAdmin !== false,
  );

  if (status && !isAdmin) return <Redirect href="/settings" />;

  if (!overview) {
    return (
      <SettingsPage title="Role" backHref="/settings">
        <Card icon={Shield} title="Role" error={error}>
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

  const role = overview.roles.find((candidate) => candidate.id === roleId);
  if (!role) {
    return (
      <SettingsPage title="Role not found" backHref="/settings">
        <Card icon={TriangleAlert} title="Role not found" tone="warn">
          <Text color="muted" size={13}>
            This role does not exist on the hub.
          </Text>
        </Card>
      </SettingsPage>
    );
  }

  const { permissions } = role;
  const { plugins, links } = overview;
  const hidden = new Set(permissions.hiddenLinks);

  const save = (next: MemberPermissions, message?: string) => void saveRole(role.id, next, message);

  const applyPreset = (preset: AccessPreset) =>
    save(presetPermissions(preset, plugins, links), PRESETS[preset].message);

  const toggleLink = (url: string, visible: boolean) => {
    const hiddenLinks = permissions.hiddenLinks.filter((hiddenUrl) => hiddenUrl !== url);
    if (!visible) hiddenLinks.push(url);
    save({ ...permissions, hiddenLinks });
  };

  const setPluginLevel = (pluginId: string, level: PluginAccessLevel) =>
    save({ ...permissions, plugins: { ...permissions.plugins, [pluginId]: level } });

  const matchedUsers =
    role.source === "builtin"
      ? overview.users.filter((u) => {
          const known = new Set(overview.roles.filter((r) => r.source === "oidc").map((r) => r.id));
          return u.role !== "admin" && !u.groups.some((group) => known.has(group));
        })
      : overview.users.filter((u) => u.role !== "admin" && u.groups.includes(role.id));

  const subtitle =
    role.source === "builtin"
      ? "Fallback role for members without a matching Pocket ID group"
      : `Pocket ID group "${role.id}"`;

  return (
    <SettingsPage
      title={role.name}
      subtitle={subtitle}
      backHref="/settings"
      action={saving ? <Badge tone="muted">Saving…</Badge> : undefined}
    >
      <View style={[{ gap }, isWide && styles.columns]}>
        <View style={[{ gap }, isWide && styles.mainColumn]}>
          <Card icon={Shield} title="Plugin Access">
            <Text color="muted" size={13}>
              {matchedUsers.length > 0
                ? `Applies to ${matchedUsers.map((u) => u.name).join(", ")}.`
                : "No signed-in non-admin users currently match this role."}
            </Text>
            <View style={styles.actions}>
              {(Object.keys(PRESETS) as AccessPreset[]).map((preset) => (
                <Button key={preset} disabled={saving} onPress={() => applyPreset(preset)}>
                  {PRESETS[preset].label}
                </Button>
              ))}
            </View>
            {groupPlugins(plugins, findPluginSection).map(({ section, ids }) => (
              <View key={section} style={styles.group}>
                <Text color="muted" size={11.5} weight="500">
                  {SECTIONS.find(({ id }) => id === section)?.label ?? section}
                </Text>
                {ids.map((pluginId) => {
                  const label = findPluginLabel(pluginId);
                  return (
                    <View
                      key={pluginId}
                      style={[
                        styles.permission,
                        isWide && styles.permissionWide,
                        { backgroundColor: colors.bg, borderColor: colors.border },
                      ]}
                    >
                      <Text size={13.5} weight="500" style={isWide && styles.permissionName}>
                        {label}
                      </Text>
                      <SegmentedControl
                        label={`${label} access`}
                        options={ACCESS_OPTIONS}
                        value={permissions.plugins[pluginId] ?? "none"}
                        disabled={saving}
                        onChange={(level) => setPluginLevel(pluginId, level)}
                      />
                    </View>
                  );
                })}
              </View>
            ))}
          </Card>
        </View>

        <View style={[{ gap }, isWide && styles.sideColumn]}>
          <Card icon={Link2} title="Sections & Service Links">
            <View style={styles.switches}>
              <Switch
                label="System page & infra alerts"
                checked={permissions.showSystemSection}
                disabled={saving}
                onChange={(showSystemSection) => save({ ...permissions, showSystemSection })}
              />
              <Switch
                label="Recent activity feed"
                checked={permissions.showActivity}
                disabled={saving}
                onChange={(showActivity) => save({ ...permissions, showActivity })}
              />
              <Switch
                label="Echo voice announcements"
                checked={permissions.allowSpeech}
                disabled={saving}
                onChange={(allowSpeech) => save({ ...permissions, allowSpeech })}
              />
            </View>
            {links.length > 0 && (
              <View style={styles.group}>
                <Text color="muted" size={11.5} weight="500">
                  Visible service links
                </Text>
                <View style={styles.switches}>
                  {links.map(({ label, url }) => (
                    <Switch
                      key={url}
                      label={label}
                      checked={!hidden.has(url)}
                      disabled={saving}
                      onChange={(visible) => toggleLink(url, visible)}
                    />
                  ))}
                </View>
              </View>
            )}
          </Card>

          {role.source === "oidc" && (
            <Card icon={Trash2} title="Remove Role">
              <Text color="muted" size={13}>
                Remove saved hub permissions for this group. If the group still exists in Pocket ID,
                it will reappear on the next sync.
              </Text>
              <View style={styles.actions}>
                <Button
                  variant="danger"
                  icon={Trash2}
                  disabled={saving}
                  onPress={() => {
                    void deleteRole(role.id, role.name).then(() => router.replace("/settings"));
                  }}
                >
                  Remove saved role
                </Button>
              </View>
            </Card>
          )}
        </View>
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "flex-start" },
  mainColumn: { flex: 1.35, minWidth: 0 },
  sideColumn: { flex: 1, minWidth: 0 },
  group: { gap: 8 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  switches: { gap: 10 },
  permission: {
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  permissionWide: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  permissionName: { flexGrow: 1, flexShrink: 1, flexBasis: 110 },
});
