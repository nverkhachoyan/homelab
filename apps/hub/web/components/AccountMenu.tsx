import { ChevronRight, Laptop, LogOut, Shield, Smartphone, Trash2, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AuthSessionSummary, AuthUser } from "../../server/types.js";
import { authApi } from "../api";
import { useToast } from "../hooks/useToast";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { sectionUrl } from "../sections";
import { Badge } from "./Badge";

interface AccountMenuProps {
  user: AuthUser;
  oidcEnabled: boolean;
  onSignedOut(): void;
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AccountMenu({ user, oidcEnabled, onSignedOut }: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<AuthSessionSummary[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const toast = useToast();

  useEffect(() => {
    if (!open) return;
    let active = true;
    void authApi
      .listSessions()
      .then((res) => {
        if (active) setSessions(res.sessions);
      })
      .catch(() => {
        if (active) setSessions([]);
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleRevoke = async (session: AuthSessionSummary) => {
    setBusyId(session.id);
    try {
      await authApi.revokeSession(session.id);
      if (session.current) {
        onSignedOut();
        return;
      }
      setSessions((prev) => prev?.filter((item) => item.id !== session.id) ?? null);
      toast("ok", "Session revoked");
    } catch (err) {
      toast("err", errorMessage(err, "Could not revoke session"));
    } finally {
      setBusyId(null);
    }
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await authApi.logout();
      onSignedOut();
    } catch (err) {
      toast("err", errorMessage(err, "Could not sign out"));
      setSigningOut(false);
    }
  };

  return (
    <div className="account-menu" ref={containerRef}>
      <button
        type="button"
        className="icon-btn account-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`${user.name}${user.email ? ` (${user.email})` : ""}`}
        aria-label="Account and sessions"
      >
        {user.name ? (
          <span className="account-initials">{initialsFor(user.name)}</span>
        ) : (
          <User size={16} />
        )}
      </button>

      {open && (
        <div className="account-popover" role="dialog" aria-label="Account">
          <div className="account-header">
            <div className="account-identity">
              <strong>{user.name}</strong>
              {user.email && <span className="account-email">{user.email}</span>}
            </div>
            <Badge tone={user.role === "admin" ? "ok" : "muted"}>
              {user.role === "admin" ? "Admin" : "Family"}
            </Badge>
          </div>

          {user.role === "admin" && (
            <a
              href={sectionUrl("admin")}
              className="account-admin-link"
              onClick={() => setOpen(false)}
            >
              <span className="account-admin-label">
                <Shield size={14} />
                Admin &amp; family access
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </a>
          )}

          {oidcEnabled && (
            <div className="account-sessions">
              <span className="sub-label">Active devices</span>
              {sessions === null ? (
                <p className="empty">Loading sessions…</p>
              ) : sessions.length === 0 ? (
                <p className="empty">No active sessions</p>
              ) : (
                <div className="session-list">
                  {sessions.map((session) => (
                    <div key={session.id} className="session-row">
                      <span className="session-icon" aria-hidden="true">
                        {session.kind === "bearer" ? (
                          <Smartphone size={14} />
                        ) : (
                          <Laptop size={14} />
                        )}
                      </span>
                      <div className="session-meta">
                        <span className="session-name">
                          {session.deviceName ?? "Browser"}
                          {session.current && <span className="session-current">This device</span>}
                        </span>
                        <span className="session-time">
                          Active {formatTimeAgo(session.lastSeenAt)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn session-revoke"
                        disabled={busyId === session.id}
                        onClick={() => void handleRevoke(session)}
                        title={session.current ? "Sign out this device" : "Revoke device"}
                        aria-label={`Revoke ${session.deviceName ?? "session"}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {oidcEnabled && (
            <div className="account-footer">
              <button
                type="button"
                className="btn-secondary account-logout"
                disabled={signingOut}
                onClick={() => void handleLogout()}
              >
                <LogOut size={14} />
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
