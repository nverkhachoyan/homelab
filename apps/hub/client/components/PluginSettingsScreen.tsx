import { Redirect, useLocalSearchParams } from "expo-router";
import {
  Activity,
  BellRing,
  Eye,
  RefreshCw,
  Shield,
  Sliders,
  TriangleAlert,
  X,
} from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import type { PluginAccessLevel } from "../../server/types.js";
import { useAdminOverview } from "../hooks/useAdmin";
import { useAlertSettings } from "../hooks/useAlertSettings";
import { useLayout } from "../hooks/useLayout";
import { useSections } from "../hooks/useSections";
import { ACCESS_OPTIONS, accessLevelLabel, resolveInheritedPluginLevel } from "../lib/admin";
import { findPluginLabel, findPluginSection, findPluginUi } from "../plugin";
import { SECTIONS } from "../sections";
import { metrics, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Boundary } from "./Boundary";
import { Button } from "./Button";
import { Card } from "./Card";
import { SegmentedControl } from "./SegmentedControl";
import { Select } from "./Select";
import { SettingsPage } from "./SettingsLayout";
import { CardSkeleton } from "./Skeleton";
import { Switch } from "./Switch";
import { Text } from "./Text";

export function PluginSettingsScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = typeof rawId === "string" ? decodeURIComponent(rawId) : "";
  const { colors } = useTheme();
  const { isWide, gap } = useLayout();
  const { status } = useSections();
  const isAdmin = status?.capabilities?.admin;
  const { overview, error, saving, load, savePluginSettings, savePluginAccess } = useAdminOverview(
    isAdmin !== false,
  );
  const { settings: alertSettings, change: changePhoneAlert } = useAlertSettings();

  if (status && !isAdmin) return <Redirect href="/settings" />;

  const ui = findPluginUi(id);
  const label = findPluginLabel(id);
  const sectionLabel =
    SECTIONS.find((section) => section.id === findPluginSection(id))?.label ?? "System";
  const detail = overview?.pluginDetails.find((plugin) => plugin.id === id);

  if (!overview) {
    return (
      <SettingsPage title={label} subtitle={sectionLabel} backHref="/settings">
        <Card icon={ui?.icon ?? Sliders} title={label} error={error}>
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

  if (!detail) {
    return (
      <SettingsPage title={label} subtitle={sectionLabel} backHref="/settings">
        <Card icon={TriangleAlert} title="Plugin not found" tone="warn">
          <Text color="muted" size={13}>
            This plugin is not currently loaded on the hub.
          </Text>
        </Card>
      </SettingsPage>
    );
  }

  const members = overview.users.filter((user) => user.role !== "admin");
  const overriddenMembers = members.filter(
    (user) =>
      overview.userOverrides[user.id]?.plugins &&
      id in (overview.userOverrides[user.id]?.plugins ?? {}),
  );
  const availableMembers = members.filter(
    (user) =>
      !(
        overview.userOverrides[user.id]?.plugins &&
        id in (overview.userOverrides[user.id]?.plugins ?? {})
      ),
  );
  const pluginPhoneAlerts =
    alertSettings?.alerts.filter((alert) => alert.id.startsWith(`${id}/`)) ?? [];
  const hasOverviewWidget = Boolean(ui?.home && Object.keys(ui.home).length > 0);
  const hasSectionCards = (ui?.cards.length ?? 0) > 0;
  const PluginSpecificSettings = ui?.settings;

  const setRoleLevel = (roleId: string, level: PluginAccessLevel) =>
    void savePluginAccess(id, { roles: { [roleId]: level } });

  const setUserOverride = (userId: string, level: PluginAccessLevel | null) =>
    void savePluginAccess(id, { users: { [userId]: level } });

  return (
    <SettingsPage
      title={label}
      subtitle={`${sectionLabel} · ${id}`}
      backHref="/settings"
      action={saving ? <Badge tone="muted">Saving…</Badge> : undefined}
    >
      {(detail.error || detail.pill || detail.activeAlerts > 0) && (
        <Card
          icon={detail.error ? TriangleAlert : Activity}
          title="Status"
          tone={detail.error ? "err" : detail.pill?.tone === "warn" ? "warn" : undefined}
        >
          {detail.error && (
            <Text role="alert" color="err" size={13}>
              {detail.error}
            </Text>
          )}
          <View style={styles.badges}>
            {detail.pill && <Badge tone={detail.pill.tone}>{detail.pill.text}</Badge>}
            {detail.activeAlerts > 0 && (
              <Badge tone={detail.settings.muteAlerts ? "muted" : "warn"}>
                {detail.activeAlerts} active {detail.activeAlerts === 1 ? "alert" : "alerts"}
                {detail.settings.muteAlerts ? " (muted)" : ""}
              </Badge>
            )}
          </View>
        </Card>
      )}

      <View style={[{ gap }, isWide && styles.columns]}>
        <View style={[{ gap }, isWide && styles.mainColumn]}>
          <Card icon={Shield} title="Access">
            <Text color="muted" size={13}>
              Set access per Pocket ID group role, or add a per-person override. Admins always keep
              full control.
            </Text>
            <View style={styles.group}>
              <Text color="muted" size={11.5} weight="500">
                By role
              </Text>
              {overview.roles.map((role) => (
                <View
                  key={role.id}
                  style={[
                    styles.accessRow,
                    isWide && styles.accessRowWide,
                    { backgroundColor: colors.bg, borderColor: colors.border },
                  ]}
                >
                  <View style={styles.rowText}>
                    <Text size={13.5} weight="500">
                      {role.name}
                    </Text>
                    <Text color="muted" size={11.5}>
                      {role.source === "builtin" ? "Fallback role" : "Pocket ID group"}
                    </Text>
                  </View>
                  <SegmentedControl
                    label={`${role.name} access for ${label}`}
                    options={ACCESS_OPTIONS}
                    value={role.permissions.plugins[id] ?? "none"}
                    disabled={saving}
                    onChange={(level) => setRoleLevel(role.id, level)}
                  />
                </View>
              ))}
            </View>

            <View style={styles.group}>
              <Text color="muted" size={11.5} weight="500">
                Per-person overrides
              </Text>
              {overriddenMembers.length === 0 && (
                <Text color="muted" size={13}>
                  No per-person overrides for this plugin.
                </Text>
              )}
              {overriddenMembers.map((user) => {
                const inherited = resolveInheritedPluginLevel(user.groups, overview.roles, id);
                const level = overview.userOverrides[user.id]?.plugins?.[id] ?? inherited;
                return (
                  <View
                    key={user.id}
                    style={[
                      styles.accessRow,
                      isWide && styles.accessRowWide,
                      { backgroundColor: colors.bg, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.rowText}>
                      <Text size={13.5} weight="500">
                        {user.name}
                      </Text>
                      <Text color="muted" size={11.5}>
                        Overrides inherited ({accessLevelLabel(inherited)})
                      </Text>
                    </View>
                    <View style={styles.overrideControls}>
                      <SegmentedControl
                        label={`${user.name} override for ${label}`}
                        options={ACCESS_OPTIONS}
                        value={level}
                        disabled={saving}
                        onChange={(next) => setUserOverride(user.id, next)}
                      />
                      <Button
                        variant="ghost"
                        icon={X}
                        label={`Reset ${user.name} override`}
                        disabled={saving}
                        onPress={() => setUserOverride(user.id, null)}
                      />
                    </View>
                  </View>
                );
              })}

              {availableMembers.length > 0 && (
                <View style={styles.addOverride}>
                  <Select<string>
                    label="Add person override"
                    value=""
                    disabled={saving}
                    options={[
                      { value: "", label: "Choose a person…" },
                      ...availableMembers.map((user) => ({
                        value: user.id,
                        label: `${user.name} (currently ${accessLevelLabel(
                          resolveInheritedPluginLevel(user.groups, overview.roles, id),
                        )})`,
                      })),
                    ]}
                    onChange={(userId) => {
                      if (!userId) return;
                      const user = availableMembers.find((candidate) => candidate.id === userId);
                      const inherited = user
                        ? resolveInheritedPluginLevel(user.groups, overview.roles, id)
                        : "none";
                      setUserOverride(userId, inherited === "none" ? "read" : "none");
                    }}
                  />
                </View>
              )}
            </View>
          </Card>
        </View>

        <View style={[{ gap }, isWide && styles.sideColumn]}>
          {(hasOverviewWidget || hasSectionCards) && (
            <Card icon={Eye} title="Visibility">
              <View style={styles.switches}>
                {hasOverviewWidget && (
                  <Switch
                    label="Show on Overview"
                    checked={detail.settings.showOnOverview}
                    disabled={saving}
                    onChange={(showOnOverview) => void savePluginSettings(id, { showOnOverview })}
                  />
                )}
                {hasSectionCards && (
                  <Switch
                    label={`Show cards on ${sectionLabel}`}
                    checked={detail.settings.showCards}
                    disabled={saving}
                    onChange={(showCards) => void savePluginSettings(id, { showCards })}
                  />
                )}
              </View>
              <Text color="muted" size={12.5}>
                Hiding cards or Overview widgets keeps the plugin running for alerts, schedules, and
                automations.
              </Text>
            </Card>
          )}

          <Card icon={BellRing} title="Alerts & Notifications">
            <View style={styles.switches}>
              {detail.hasAlerts && (
                <Switch
                  label="Dashboard & admin alerts"
                  checked={!detail.settings.muteAlerts}
                  disabled={saving}
                  onChange={(enabled) => void savePluginSettings(id, { muteAlerts: !enabled })}
                />
              )}
              {detail.announces && (
                <Switch
                  label="Echo voice announcements"
                  checked={!detail.settings.muteVoice}
                  disabled={saving}
                  onChange={(enabled) => void savePluginSettings(id, { muteVoice: !enabled })}
                />
              )}
              <Switch
                label="Record activity history"
                checked={!detail.settings.muteActivity}
                disabled={saving}
                onChange={(enabled) => void savePluginSettings(id, { muteActivity: !enabled })}
              />
            </View>

            {pluginPhoneAlerts.length > 0 && (
              <View style={[styles.group, styles.divider, { borderColor: colors.border }]}>
                <Text color="muted" size={11.5} weight="500">
                  Your phone alerts
                </Text>
                {pluginPhoneAlerts.map(({ id: alertId, title, detail: alertDetail, enabled }) => (
                  <View key={alertId} style={styles.alertRow}>
                    <View style={styles.rowText}>
                      <Text size={13.5} weight="500">
                        {title}
                      </Text>
                      <Text color="muted" size={12}>
                        {alertDetail}
                      </Text>
                    </View>
                    <Switch
                      label={title}
                      hideLabel
                      checked={enabled}
                      onChange={(next) => changePhoneAlert(alertId, next)}
                    />
                  </View>
                ))}
              </View>
            )}
          </Card>

          {PluginSpecificSettings && (
            <Boundary
              fallback={(message) => (
                <Card icon={TriangleAlert} title="Plugin settings" tone="err">
                  <Text color="err" size={13}>
                    {message}
                  </Text>
                </Card>
              )}
            >
              <PluginSpecificSettings />
            </Boundary>
          )}
        </View>
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: "row", alignItems: "flex-start" },
  mainColumn: { flex: 1.25, minWidth: 0 },
  sideColumn: { flex: 1, minWidth: 0 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  group: { gap: 8 },
  switches: { gap: 10 },
  accessRow: {
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: metrics.controlRadius,
  },
  accessRowWide: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  rowText: { flex: 1, minWidth: 120, gap: 2 },
  overrideControls: { flexDirection: "row", alignItems: "center", gap: 6 },
  addOverride: { paddingTop: 4 },
  divider: { paddingTop: 12, borderTopWidth: 1 },
  alertRow: { flexDirection: "row", alignItems: "center", gap: 12 },
});
