import { Film, Play, RefreshCw, Tv, Workflow } from "lucide-react";
import { Badge, Card, type PluginUi, pluginApi, Tile, useAction, usePolling } from "../../web/sdk";
import type {
  ArrStatus,
  DecypharrStatus,
  JellyfinSession,
  JellyseerrStatus,
  MediaStatus,
  RealDebridStatus,
} from "./types.js";

const api = pluginApi("media");
const getStatus = () => api.get<MediaStatus>("status");

function RealDebridStat({ realDebrid }: { realDebrid: RealDebridStatus }) {
  return (
    <div className="stat-box">
      <span className="stat-label">Real-Debrid</span>
      {realDebrid.online ? (
        <>
          <strong className="stat-value accent">{realDebrid.premiumDaysLeft ?? "?"}d left</strong>
          <span className="stat-sub">
            {realDebrid.username} · {realDebrid.accountType}
          </span>
        </>
      ) : (
        <strong className="stat-value dim">Offline</strong>
      )}
    </div>
  );
}

function SessionItem({ session }: { session: JellyfinSession }) {
  return (
    <div className="session-item">
      <div className="session-top">
        <div>
          <div className="session-title">
            <Play size={12} /> {session.title}
          </div>
          {session.subtitle && <div className="session-sub">{session.subtitle}</div>}
        </div>
        <Badge tone={session.playMethod === "Transcode" ? "warn" : "ok"}>
          {session.isPaused ? "Paused" : session.playMethod}
        </Badge>
      </div>
      <div className="session-meta">
        <span>
          {session.user} · {session.device}
        </span>
        <span>{session.progressPercent}%</span>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${session.progressPercent}%` }} />
      </div>
    </div>
  );
}

function JellyseerrRow({ jellyseerr }: { jellyseerr: JellyseerrStatus }) {
  const { online, pendingCount } = jellyseerr;
  return (
    <div className="session-item">
      <div className="session-top">
        <div className="session-title">Jellyseerr</div>
        {online ? (
          <Badge tone={pendingCount > 0 ? "accent" : "ok"}>{pendingCount} pending</Badge>
        ) : (
          <Badge tone="err">Offline</Badge>
        )}
      </div>
      {jellyseerr.error && <div className="session-sub">{jellyseerr.error}</div>}
    </div>
  );
}

function ArrRow({ arr }: { arr: ArrStatus }) {
  const problems = arr.warnings.length;
  const hasError = arr.warnings.some((warning) => warning.type === "error");
  return (
    <div className="session-item">
      <div className="session-top">
        <div className="session-title">{arr.name}</div>
        {!arr.online ? (
          <Badge tone="err">Offline</Badge>
        ) : (
          <Badge tone={hasError ? "err" : problems || arr.stuckCount ? "warn" : "ok"}>
            {problems || arr.stuckCount ? "Attention" : "Online"}
          </Badge>
        )}
      </div>
      {arr.error && <div className="session-sub">{arr.error}</div>}
      {arr.stuckCount > 0 && (
        <div className="session-sub">
          {arr.stuckCount} stuck of {arr.queueCount} queued
        </div>
      )}
      {arr.warnings.map((warning) => (
        <div key={`${warning.source}-${warning.message}`} className="session-sub">
          {warning.message}
        </div>
      ))}
    </div>
  );
}

function DecypharrRow({ decypharr }: { decypharr: DecypharrStatus }) {
  const mountBroken = decypharr.mountOk === false;
  return (
    <div className="session-item">
      <div className="session-top">
        <div className="session-title">Decypharr</div>
        <Badge tone={decypharr.online && !mountBroken ? "ok" : "err"}>
          {!decypharr.online ? "Offline" : mountBroken ? "Mount error" : "Online"}
        </Badge>
      </div>
      {decypharr.error && <div className="session-sub">{decypharr.error}</div>}
    </div>
  );
}

function Pipeline({ status }: { status: MediaStatus }) {
  const { jellyseerr, radarr, sonarr, decypharr } = status;
  if (!jellyseerr && !radarr && !sonarr && !decypharr) return null;
  return (
    <div className="subsection">
      <div className="sub-label">
        <Workflow size={13} />
        Pipeline
      </div>
      <div className="session-list">
        {jellyseerr && <JellyseerrRow jellyseerr={jellyseerr} />}
        {radarr && <ArrRow arr={radarr} />}
        {sonarr && <ArrRow arr={sonarr} />}
        {decypharr && <DecypharrRow decypharr={decypharr} />}
      </div>
    </div>
  );
}

function MediaCard() {
  const { data, error } = usePolling(getStatus, 15_000);
  const { busy, run } = useAction();
  const jellyfin = data?.jellyfin;
  const sessions = jellyfin?.activeSessions ?? [];

  const scan = () =>
    run(async () => {
      await api.post("scan");
      return "Jellyfin library scan triggered";
    }, "Scan failed");

  return (
    <Card
      icon={Tv}
      title="Media"
      error={error ?? jellyfin?.error}
      action={
        jellyfin?.online && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void scan()}
            disabled={busy}
          >
            <RefreshCw size={13} className={busy ? "spin" : ""} />
            Scan library
          </button>
        )
      }
    >
      <div className="stats-row">
        {data?.realDebrid && <RealDebridStat realDebrid={data.realDebrid} />}
        <div className="stat-box">
          <span className="stat-label">Movies</span>
          <strong className="stat-value">{jellyfin?.online ? jellyfin.movieCount : "—"}</strong>
          <span className="stat-sub">Jellyfin</span>
        </div>
        <div className="stat-box">
          <span className="stat-label">Shows</span>
          <strong className="stat-value">{jellyfin?.online ? jellyfin.seriesCount : "—"}</strong>
          <span className="stat-sub">{jellyfin?.episodeCount ?? 0} eps</span>
        </div>
      </div>

      <div className="subsection">
        <div className="sub-label">
          <Film size={13} />
          Now playing ({sessions.length})
        </div>
        {sessions.length > 0 ? (
          <div className="session-list">
            {sessions.map((session) => (
              <SessionItem key={session.id} session={session} />
            ))}
          </div>
        ) : (
          <p className="empty">No active Jellyfin streams right now.</p>
        )}
      </div>

      {data && <Pipeline status={data} />}
    </Card>
  );
}

function MediaTile() {
  const { data } = usePolling(getStatus, 15_000);
  const jellyfin = data?.jellyfin;
  const playing = jellyfin?.activeSessions.length ?? 0;
  return (
    <Tile
      icon={Tv}
      label="Media"
      value={
        !jellyfin ? "—" : !jellyfin.online ? "Offline" : playing ? `${playing} playing` : "Idle"
      }
      detail={jellyfin?.online && `${jellyfin.movieCount} movies · ${jellyfin.seriesCount} shows`}
      tone={jellyfin && !jellyfin.online ? "err" : playing ? "accent" : undefined}
    />
  );
}

export default {
  icon: Tv,
  section: "media",
  cards: [MediaCard],
  tiles: [MediaTile],
} satisfies PluginUi;
