import { useFocusEffect } from "expo-router";
import {
  ExternalLink,
  Link2,
  LogOut,
  RefreshCw,
  Shield,
  Sliders,
  UserCheck,
  Users,
  UserX,
} from "lucide-react-native";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import type {
  AdminOverviewResponse,
  AdminUserSummary,
  MemberPermissions,
  PluginAccessLevel,
} from "../../server/types.js";
import { adminApi } from "../api";
import { useHub } from "../hooks/useHub";
import { useLayout } from "../hooks/useLayout";
import {
  type AccessPreset,
  groupPlugins,
  PRESETS,
  pluginLabel,
  presetPermissions,
} from "../lib/admin";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { metrics, useTheme } from "../theme";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";
import { SegmentedControl } from "./SegmentedControl";
import { CardSkeleton } from "./Skeleton";
import { Switch } from "./Switch";
import { Text } from "./Text";
import { useToast } from "./Toast";

type AdminTab = "access" | "users";

const ACCESS_OPTIONS: ReadonlyArray<{ value: PluginAccessLevel; label: string }> = [
  { value: "none", label: "Off" },
  { value: "read", label: "View" },
  { value: "control", label: "Control" },
];

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text color="muted" size={11.5} weight="500">
        {label}
      </Text>
      {children}
    </View>
  );
}

interface PluginAccessRowProps {
  id: string;
  level: PluginAccessLevel;
  disabled: boolean;
  onChange(level: PluginAccessLevel): void;
}

function PluginAccessRow({ id, level, disabled, onChange }: PluginAccessRowProps) {
  const { colors } = useTheme();
  const { isWide } = useLayout();
  const label = pluginLabel(id);
  return (
    <View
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
        value={level}
        disabled={disabled}
        onChange={onChange}
      />
    </View>
  );
}

interface FamilyAccessProps {
  overview: AdminOverviewResponse;
  saving: boolean;
  onSave(next: MemberPermissions, message?: string): void;
}

function FamilyAccess({ overview, saving, onSave }: FamilyAccessProps) {
  const { isWide, gap } = useLayout();
  const { permissions, plugins, links } = overview;
  const hidden = new Set(permissions.hiddenLinks);

  const applyPreset = (preset: AccessPreset) =>
    onSave(presetPermissions(preset, plugins, links), PRESETS[preset].message);

  const toggleLink = (url: string, visible: boolean) => {
    const hiddenLinks = permissions.hiddenLinks.filter((hiddenUrl) => hiddenUrl !== url);
    if (!visible) hiddenLinks.push(url);
    onSave({ ...permissions, hiddenLinks });
  };

  return (
    <View style={[{ gap }, isWide && styles.columns]}>
      <View style={isWide && styles.mainColumn}>
        <Card
          icon={Shield}
          title="Family Member Access"
          action={saving && <Badge tone="muted">Saving…</Badge>}
        >
          <Text color="muted" size={13}>
            Choose what non-admin family accounts can see and control. Admins always keep full
            access.
          </Text>
          <View style={styles.actions}>
            {(Object.keys(PRESETS) as AccessPreset[]).map((preset) => (
              <Button key={preset} disabled={saving} onPress={() => applyPreset(preset)}>
                {PRESETS[preset].label}
              </Button>
            ))}
          </View>
          {groupPlugins(plugins, findPluginSection).map(({ section, ids }) => (
            <Group
              key={section}
              label={SECTIONS.find(({ id }) => id === section)?.label ?? section}
            >
              {ids.map((id) => (
                <PluginAccessRow
                  key={id}
                  id={id}
                  level={permissions.plugins[id] ?? "none"}
                  disabled={saving}
                  onChange={(level) =>
                    onSave({ ...permissions, plugins: { ...permissions.plugins, [id]: level } })
                  }
                />
              ))}
            </Group>
          ))}
        </Card>
      </View>

      <View style={isWide && styles.sideColumn}>
        <Card icon={Link2} title="Sections & Service Links">
          <View style={styles.switches}>
            <Switch
              label="System page & infra alerts"
              checked={permissions.showSystemSection}
              disabled={saving}
              onChange={(showSystemSection) => onSave({ ...permissions, showSystemSection })}
            />
            <Switch
              label="Recent activity feed"
              checked={permissions.showActivity}
              disabled={saving}
              onChange={(showActivity) => onSave({ ...permissions, showActivity })}
            />
            <Switch
              label="Echo voice announcements"
              checked={permissions.allowSpeech}
              disabled={saving}
              onChange={(allowSpeech) => onSave({ ...permissions, allowSpeech })}
            />
          </View>
          {links.length > 0 && (
            <Group label="Visible service links">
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
            </Group>
          )}
        </Card>
      </View>
    </View>
  );
}

interface UserCardProps {
  user: AdminUserSummary;
  isSelf: boolean;
  busy: boolean;
  onSignOutDevices(): void;
  onToggleDisabled(): void;
}

function UserCard({ user, isSelf, busy, onSignOutDevices, onToggleDisabled }: UserCardProps) {
  const { colors } = useTheme();
  const isAdmin = user.role === "admin";
  const isDisabled = Boolean(user.disabledAt);
  const devices = user.activeSessionCount;
  return (
    <View style={[styles.user, { backgroundColor: colors.bg, borderColor: colors.border }]}>
      <View style={styles.userHead}>
        <View style={styles.identity}>
          <Text weight="600" numberOfLines={1}>
            {user.name}
            {isSelf && (
              <Text color="accent" size={12} weight="500">
                {"  You"}
              </Text>
            )}
          </Text>
          {user.email && (
            <Text color="muted" size={12.5} numberOfLines={1}>
              {user.email}
            </Text>
          )}
        </View>
        <Badge tone={isAdmin ? "ok" : "muted"}>{isAdmin ? "Admin" : "Family"}</Badge>
        {isDisabled && <Badge tone="err">Disabled</Badge>}
      </View>
      <Text color="muted" size={12}>
        {`${devices} active ${devices === 1 ? "device" : "devices"}`}
        {user.lastSeenAt && ` · Last active ${formatTimeAgo(user.lastSeenAt)}`}
      </Text>
      <View style={styles.actions}>
        <Button icon={LogOut} disabled={busy || devices === 0} onPress={onSignOutDevices}>
          Sign out devices
        </Button>
        {!isSelf && (
          <Button
            variant={isDisabled ? "secondary" : "danger"}
            icon={isDisabled ? UserCheck : UserX}
            disabled={busy}
            onPress={onToggleDisabled}
          >
            {isDisabled ? "Re-enable" : "Disable"}
          </Button>
        )}
      </View>
    </View>
  );
}

function UserAccounts({
  overview,
  onChanged,
}: {
  overview: AdminOverviewResponse;
  onChanged(): Promise<void>;
}) {
  const { user: currentUser } = useHub();
  const showToast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const { users, oidcIssuer } = overview;

  const change = async (id: string, action: () => Promise<string>, failureText: string) => {
    setBusyId(id);
    try {
      showToast("ok", await action());
      await onChanged();
    } catch (err) {
      showToast("err", errorMessage(err, failureText));
    } finally {
      setBusyId(null);
    }
  };

  const toggleDisabled = ({ id, name, disabledAt }: AdminUserSummary) =>
    change(
      id,
      async () => {
        await adminApi.setUserDisabled(id, !disabledAt);
        return disabledAt ? `Re-enabled ${name}` : `Disabled ${name}`;
      },
      "Could not update user",
    );

  const signOutDevices = ({ id, name }: AdminUserSummary) =>
    change(
      id,
      async () => {
        const { revoked } = await adminApi.revokeUserSessions(id);
        if (revoked === 0) return `${name} has no active sessions`;
        return `Signed out ${revoked} ${revoked === 1 ? "device" : "devices"} for ${name}`;
      },
      "Could not revoke sessions",
    );

  const openIssuer = (url: string) => {
    Linking.openURL(url).catch((err: unknown) =>
      showToast("err", errorMessage(err, "Could not open Pocket ID")),
    );
  };

  return (
    <Card
      icon={Users}
      title="Users & Devices"
      action={
        oidcIssuer && (
          <Button size="sm" icon={ExternalLink} onPress={() => openIssuer(oidcIssuer)}>
            Pocket ID
          </Button>
        )
      }
    >
      <Text color="muted" size={13}>
        Invite new family members and manage passkeys or group roles in Pocket ID. Users appear here
        after their first sign-in.
      </Text>
      {users.length === 0 && (
        <Text color="muted" size={13}>
          No users have signed in yet.
        </Text>
      )}
      {users.map((user) => (
        <UserCard
          key={user.id}
          user={user}
          isSelf={user.id === currentUser?.id}
          busy={busyId === user.id}
          onSignOutDevices={() => void signOutDevices(user)}
          onToggleDisabled={() => void toggleDisabled(user)}
        />
      ))}
    </Card>
  );
}

export function AdminPanel() {
  const showToast = useToast();
  const { gap } = useLayout();
  const [tab, setTab] = useState<AdminTab>("access");
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saves = useRef(0);

  const load = useCallback(async () => {
    const savesBefore = saves.current;
    try {
      const next = await adminApi.getOverview();
      setOverview((prev) =>
        prev && saves.current !== savesBefore ? { ...next, permissions: prev.permissions } : next,
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Failed to load admin settings"));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const savePermissions = async (next: MemberPermissions, message = "Permissions saved") => {
    if (!overview) return;
    const previous = overview.permissions;
    const apply = (permissions: MemberPermissions) =>
      setOverview((current) => current && { ...current, permissions });
    saves.current += 1;
    apply(next);
    setSaving(true);
    try {
      apply((await adminApi.updatePermissions(next)).permissions);
      showToast("ok", message);
    } catch (err) {
      apply(previous);
      showToast("err", errorMessage(err, "Could not save permissions"));
    } finally {
      setSaving(false);
    }
  };

  if (!overview) {
    return (
      <Card icon={Shield} title="Admin" error={error}>
        {error ? (
          <Button icon={RefreshCw} onPress={() => void load()}>
            Try again
          </Button>
        ) : (
          <CardSkeleton rows={4} />
        )}
      </Card>
    );
  }

  return (
    <View style={{ gap }}>
      <View style={styles.tabs}>
        <SegmentedControl<AdminTab>
          label="Admin sections"
          options={[
            { value: "access", label: "Family Access", icon: Sliders },
            { value: "users", label: `Users (${overview.users.length})`, icon: Users },
          ]}
          value={tab}
          onChange={setTab}
        />
      </View>
      {tab === "access" ? (
        <FamilyAccess
          overview={overview}
          saving={saving}
          onSave={(next, message) => void savePermissions(next, message)}
        />
      ) : (
        <UserAccounts overview={overview} onChanged={load} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { width: "100%", maxWidth: 420 },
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
  user: { gap: 10, padding: 14, borderWidth: 1, borderRadius: metrics.radius },
  userHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  identity: { flex: 1, minWidth: 0, gap: 2 },
});
