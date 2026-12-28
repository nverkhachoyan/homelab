import {
  ExternalLink,
  Link2,
  LogOut,
  Shield,
  Sliders,
  UserCheck,
  Users,
  UserX,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  AdminOverviewResponse,
  AdminUserSummary,
  MemberPermissions,
  PluginAccessLevel,
} from "../../server/types.js";
import { adminApi } from "../api";
import { useHub } from "../hooks/useHub";
import { useToast } from "../hooks/useToast";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { findPluginSection } from "../plugin";
import { SECTIONS, type SectionId } from "../sections";
import { Badge } from "./Badge";
import { Card } from "./Card";
import { Switch } from "./Switch";

type AdminTab = "access" | "users";

const PLUGIN_LABELS: Record<string, string> = {
  "homekit-thermostat": "Thermostat",
  matter: "Lights & Blinds",
  "vangogh-diffuser": "Scent Diffuser",
  alexa: "Echo Speakers",
  frigate: "Cameras (Frigate)",
  sunpower: "Solar Energy",
  media: "Media Pipeline",
  "notion-tasks": "Notion Tasks",
  unifi: "UniFi Network",
  "proxmox-ve": "Proxmox VE",
  "proxmox-backup": "Proxmox Backups",
  "nut-ups": "UPS Battery",
  kubernetes: "Kubernetes",
};

const HOME_CONTROL_PLUGINS = new Set(["homekit-thermostat", "matter", "vangogh-diffuser", "alexa"]);
const HOME_READ_PLUGINS = new Set(["frigate", "sunpower", "media"]);
const INFRA_LINK_LABELS = new Set(["radarr", "sonarr", "prowlarr"]);

const ACCESS_OPTIONS: ReadonlyArray<{ value: PluginAccessLevel; label: string }> = [
  { value: "none", label: "Off" },
  { value: "read", label: "View" },
  { value: "control", label: "Control" },
];

function pluginLabel(id: string): string {
  return PLUGIN_LABELS[id] ?? id;
}

function sectionLabel(sectionId: SectionId): string {
  return SECTIONS.find((s) => s.id === sectionId)?.label ?? sectionId;
}

export function AdminPanel() {
  const { user: currentUser } = useHub();
  const toast = useToast();
  const [tab, setTab] = useState<AdminTab>("access");
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await adminApi.getOverview();
      setOverview(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Failed to load admin settings"));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const savePermissions = async (next: MemberPermissions, message = "Permissions saved") => {
    if (!overview) return;
    const previous = overview.permissions;
    setOverview({ ...overview, permissions: next });
    setSaving(true);
    try {
      const res = await adminApi.updatePermissions(next);
      setOverview((curr) => (curr ? { ...curr, permissions: res.permissions } : curr));
      toast("ok", message);
    } catch (err) {
      setOverview((curr) => (curr ? { ...curr, permissions: previous } : curr));
      toast("err", errorMessage(err, "Could not save permissions"));
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = (preset: "home" | "view-all" | "full") => {
    if (!overview) return;
    const plugins: Record<string, PluginAccessLevel> = {};
    for (const id of overview.plugins) {
      if (preset === "full") {
        plugins[id] = "control";
      } else if (preset === "view-all") {
        plugins[id] = HOME_CONTROL_PLUGINS.has(id) ? "control" : "read";
      } else {
        plugins[id] = HOME_CONTROL_PLUGINS.has(id)
          ? "control"
          : HOME_READ_PLUGINS.has(id)
            ? "read"
            : "none";
      }
    }
    const hiddenLinks =
      preset === "home"
        ? overview.links
            .filter((link) => INFRA_LINK_LABELS.has(link.label.trim().toLowerCase()))
            .map((link) => link.url)
        : [];
    const label =
      preset === "home"
        ? "Applied Home-only preset"
        : preset === "view-all"
          ? "Applied View-all preset"
          : "Applied Full-access preset";
    void savePermissions(
      {
        plugins,
        showSystemSection: preset !== "home",
        showActivity: true,
        allowSpeech: true,
        hiddenLinks,
      },
      label,
    );
  };

  const toggleLink = (url: string, visible: boolean) => {
    if (!overview) return;
    const hidden = new Set(overview.permissions.hiddenLinks);
    if (visible) hidden.delete(url);
    else hidden.add(url);
    void savePermissions({ ...overview.permissions, hiddenLinks: [...hidden] });
  };

  const setPluginLevel = (pluginId: string, level: PluginAccessLevel) => {
    if (!overview) return;
    void savePermissions({
      ...overview.permissions,
      plugins: { ...overview.permissions.plugins, [pluginId]: level },
    });
  };

  const handleToggleUserDisabled = async (target: AdminUserSummary) => {
    const nextDisabled = !target.disabledAt;
    setBusyUserId(target.id);
    try {
      await adminApi.setUserDisabled(target.id, nextDisabled);
      toast("ok", nextDisabled ? `Disabled ${target.name}` : `Re-enabled ${target.name}`);
      await load();
    } catch (err) {
      toast("err", errorMessage(err, "Could not update user"));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRevokeSessions = async (target: AdminUserSummary) => {
    setBusyUserId(target.id);
    try {
      const res = await adminApi.revokeUserSessions(target.id);
      toast(
        "ok",
        res.revoked > 0
          ? `Signed out ${res.revoked} ${res.revoked === 1 ? "device" : "devices"} for ${target.name}`
          : `${target.name} has no active sessions`,
      );
      await load();
    } catch (err) {
      toast("err", errorMessage(err, "Could not revoke sessions"));
    } finally {
      setBusyUserId(null);
    }
  };

  if (error && !overview) {
    return (
      <Card icon={Shield} title="Admin" error={error}>
        <p className="empty">Unable to load admin settings.</p>
      </Card>
    );
  }

  if (!overview) {
    return (
      <Card icon={Shield} title="Admin">
        <p className="empty">Loading admin settings…</p>
      </Card>
    );
  }

  const perms = overview.permissions;
  const hiddenLinks = new Set(perms.hiddenLinks);

  const groupedPlugins = new Map<SectionId, string[]>();
  for (const id of overview.plugins) {
    const sec = findPluginSection(id);
    const list = groupedPlugins.get(sec) ?? [];
    list.push(id);
    groupedPlugins.set(sec, list);
  }
  const sectionOrder: SectionId[] = ["devices", "cameras", "media", "overview", "system"];

  return (
    <div className="admin-layout">
      <div className="segmented admin-tabs" role="tablist" aria-label="Admin sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "access"}
          className={`seg-btn${tab === "access" ? " active" : ""}`}
          onClick={() => setTab("access")}
        >
          <Sliders size={15} />
          Family Access
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "users"}
          className={`seg-btn${tab === "users" ? " active" : ""}`}
          onClick={() => setTab("users")}
        >
          <Users size={15} />
          Users ({overview.users.length})
        </button>
      </div>

      {tab === "access" && (
        <div className="admin-grid">
          <Card
            icon={Shield}
            title="Family Member Access"
            action={saving && <Badge tone="muted">Saving…</Badge>}
          >
            <p className="control-sub">
              Choose what non-admin family accounts can see and control. Admins always keep full
              access.
            </p>
            <div className="chip-row">
              <button
                type="button"
                className="chip"
                disabled={saving}
                onClick={() => applyPreset("home")}
              >
                Home only
              </button>
              <button
                type="button"
                className="chip"
                disabled={saving}
                onClick={() => applyPreset("view-all")}
              >
                View all
              </button>
              <button
                type="button"
                className="chip"
                disabled={saving}
                onClick={() => applyPreset("full")}
              >
                Full access
              </button>
            </div>

            <div className="admin-groups">
              {sectionOrder.map((sec) => {
                const ids = groupedPlugins.get(sec);
                if (!ids?.length) return null;
                return (
                  <div key={sec} className="admin-group">
                    <span className="sub-label">{sectionLabel(sec)}</span>
                    <div className="admin-perm-list">
                      {ids.map((id) => {
                        const level = perms.plugins[id] ?? "none";
                        return (
                          <div key={id} className="admin-perm-row">
                            <span className="admin-perm-name">{pluginLabel(id)}</span>
                            <div className="segmented admin-perm-seg">
                              {ACCESS_OPTIONS.map((opt) => (
                                <button
                                  key={opt.value}
                                  type="button"
                                  aria-pressed={level === opt.value}
                                  aria-label={`${pluginLabel(id)}: ${opt.label}`}
                                  disabled={saving}
                                  className={`seg-btn${level === opt.value ? " active" : ""}`}
                                  onClick={() => setPluginLevel(id, opt.value)}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card icon={Link2} title="Sections & Service Links">
            <div className="admin-switches">
              <Switch
                label="System page & infra alerts"
                checked={perms.showSystemSection}
                disabled={saving}
                onChange={(checked) =>
                  void savePermissions({ ...perms, showSystemSection: checked })
                }
              />
              <Switch
                label="Recent activity feed"
                checked={perms.showActivity}
                disabled={saving}
                onChange={(checked) => void savePermissions({ ...perms, showActivity: checked })}
              />
              <Switch
                label="Echo voice announcements"
                checked={perms.allowSpeech}
                disabled={saving}
                onChange={(checked) => void savePermissions({ ...perms, allowSpeech: checked })}
              />
            </div>

            {overview.links.length > 0 && (
              <div className="admin-group">
                <span className="sub-label">Visible service links</span>
                <div className="admin-switches">
                  {overview.links.map((link) => (
                    <Switch
                      key={link.url}
                      label={link.label}
                      checked={!hiddenLinks.has(link.url)}
                      disabled={saving}
                      onChange={(checked) => toggleLink(link.url, checked)}
                    />
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "users" && (
        <Card
          icon={Users}
          title="Users & Devices"
          action={
            overview.oidcIssuer && (
              <a
                href={overview.oidcIssuer}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary admin-idp-link"
              >
                Pocket ID
                <ExternalLink size={12} />
              </a>
            )
          }
        >
          <p className="control-sub">
            Invite new family members and manage passkeys or group roles in Pocket ID. Users appear
            here after their first sign-in.
          </p>

          {overview.users.length === 0 ? (
            <p className="empty">No users have signed in yet.</p>
          ) : (
            <div className="admin-user-list">
              {overview.users.map((user) => {
                const isSelf = currentUser?.id === user.id;
                const isDisabled = Boolean(user.disabledAt);
                const busy = busyUserId === user.id;
                return (
                  <div key={user.id} className="admin-user-card">
                    <div className="admin-user-head">
                      <div className="account-identity">
                        <strong>
                          {user.name}
                          {isSelf && <span className="session-current"> You</span>}
                        </strong>
                        {user.email && <span className="account-email">{user.email}</span>}
                      </div>
                      <div className="admin-user-badges">
                        <Badge tone={user.role === "admin" ? "ok" : "muted"}>
                          {user.role === "admin" ? "Admin" : "Family"}
                        </Badge>
                        {isDisabled && <Badge tone="err">Disabled</Badge>}
                      </div>
                    </div>

                    <div className="admin-user-meta">
                      <span>
                        {user.activeSessionCount}{" "}
                        {user.activeSessionCount === 1 ? "active device" : "active devices"}
                      </span>
                      {user.lastSeenAt && <span>Last active {formatTimeAgo(user.lastSeenAt)}</span>}
                    </div>

                    <div className="admin-user-actions">
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy || user.activeSessionCount === 0}
                        onClick={() => void handleRevokeSessions(user)}
                      >
                        <LogOut size={14} />
                        Sign out devices
                      </button>
                      {!isSelf && (
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={busy}
                          onClick={() => void handleToggleUserDisabled(user)}
                        >
                          {isDisabled ? <UserCheck size={14} /> : <UserX size={14} />}
                          {isDisabled ? "Re-enable" : "Disable"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
