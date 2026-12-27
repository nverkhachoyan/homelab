import { Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import type { AuthUser, HubStatus } from "../../server/types.js";
import { useRefreshAll } from "../hooks/usePolling";
import type { ThemePreference } from "../hooks/useTheme";
import { AccountMenu } from "./AccountMenu";
import { Badge } from "./Badge";

interface HeaderProps {
  title: string;
  status: HubStatus | null;
  error: string | null;
  refreshing: boolean;
  theme: ThemePreference;
  onCycleTheme(): void;
  user?: AuthUser;
  oidcEnabled: boolean;
  onSignedOut(): void;
}

const THEME_LABELS: Record<ThemePreference, string> = {
  system: "Theme: System (click for Dark)",
  dark: "Theme: Dark (click for Light)",
  light: "Theme: Light (click for System)",
};

function ThemeIcon({ theme }: { theme: ThemePreference }) {
  if (theme === "dark") return <Moon size={16} />;
  if (theme === "light") return <Sun size={16} />;
  return <Monitor size={16} />;
}

/** Shows only what needs attention. The System page lists every connection. */
export function Header({
  title,
  status,
  error,
  refreshing,
  theme,
  onCycleTheme,
  user,
  oidcEnabled,
  onSignedOut,
}: HeaderProps) {
  const refreshAll = useRefreshAll();
  return (
    <header className="topbar">
      <h1>{title}</h1>
      <div className="topbar-status">
        {error && <Badge tone="err">Hub unreachable</Badge>}
        {!status && !error && <Badge tone="muted">Connecting…</Badge>}
        {status?.mqttConnected === false && <Badge tone="err">MQTT offline</Badge>}
        {status?.plugins.map(
          ({ id, pill }) =>
            pill &&
            pill.tone !== "ok" &&
            pill.tone !== "muted" && (
              <Badge key={id} tone={pill.tone}>
                {pill.text}
              </Badge>
            ),
        )}
        {status?.quietHours.active && (
          <Badge tone="muted">
            <Moon size={12} />
            <span className="phone-hidden">Quiet hours</span>
          </Badge>
        )}
      </div>
      <div className="topbar-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={onCycleTheme}
          title={THEME_LABELS[theme]}
          aria-label={THEME_LABELS[theme]}
        >
          <ThemeIcon theme={theme} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={refreshAll}
          title="Refresh all (R)"
          aria-label="Refresh"
        >
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
        </button>
        {user && <AccountMenu user={user} oidcEnabled={oidcEnabled} onSignedOut={onSignedOut} />}
      </div>
    </header>
  );
}
