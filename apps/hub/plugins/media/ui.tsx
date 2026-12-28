import { RefreshCw, Tv } from "lucide-react-native";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  List,
  ListRow,
  Meter,
  type PluginUi,
  pluginApi,
  Stat,
  StatRow,
  Subsection,
  Text,
  Tile,
  useAction,
  useCanControl,
  usePolling,
} from "../../client/sdk";
import type {
  ArrStatus,
  DecypharrStatus,
  JellyfinSession,
  JellyseerrStatus,
  MediaStatus,
  RealDebridStatus,
} from "./types.js";

const PLUGIN_ID = "media";
const REFRESH_MS = 15_000;

const api = pluginApi(PLUGIN_ID);
const getStatus = () => api.get<MediaStatus>("status");

function RealDebridStat({ realDebrid }: { realDebrid: RealDebridStatus }) {
  if (!realDebrid.online) return <Stat label="Real-Debrid" value="Offline" tone="muted" />;
  return (
    <Stat
      label="Real-Debrid"
      value={`${realDebrid.premiumDaysLeft ?? "?"}d left`}
      detail={[realDebrid.username, realDebrid.accountType].filter(Boolean).join(" · ")}
      tone="accent"
    />
  );
}

function MediaStats({ status: { jellyfin, realDebrid } }: { status: MediaStatus }) {
  return (
    <StatRow>
      {realDebrid && <RealDebridStat realDebrid={realDebrid} />}
      <Stat label="Movies" value={jellyfin.online ? jellyfin.movieCount : "—"} detail="Jellyfin" />
      <Stat
        label="Shows"
        value={jellyfin.online ? jellyfin.seriesCount : "—"}
        detail={`${jellyfin.episodeCount} eps`}
      />
    </StatRow>
  );
}

function SessionRow({ session }: { session: JellyfinSession }) {
  return (
    <View style={styles.session}>
      <ListRow
        title={session.title}
        detail={session.subtitle}
        trailing={
          <Badge
            tone={session.isPaused ? "muted" : session.playMethod === "Transcode" ? "warn" : "ok"}
          >
            {session.isPaused ? "Paused" : session.playMethod}
          </Badge>
        }
      />
      <Meter label={`${session.user} · ${session.device}`} percent={session.progressPercent} />
    </View>
  );
}

interface ServiceRowProps {
  name: string;
  badge: ReactNode;
  problems?: Array<string | false | undefined>;
}

function ServiceRow({ name, badge, problems = [] }: ServiceRowProps) {
  const lines = [...new Set(problems.filter((line) => typeof line === "string" && line !== ""))];
  return (
    <ListRow title={name} trailing={badge}>
      {lines.map((line) => (
        <Text key={String(line)} color="muted" size={12}>
          {line}
        </Text>
      ))}
    </ListRow>
  );
}

function JellyseerrRow({ jellyseerr }: { jellyseerr: JellyseerrStatus }) {
  const { online, pendingCount, error } = jellyseerr;
  return (
    <ServiceRow
      name="Jellyseerr"
      badge={
        online ? (
          <Badge tone={pendingCount > 0 ? "accent" : "ok"}>{pendingCount} pending</Badge>
        ) : (
          <Badge tone="err">Offline</Badge>
        )
      }
      problems={[error]}
    />
  );
}

function ArrBadge({ arr }: { arr: ArrStatus }) {
  if (!arr.online) return <Badge tone="err">Offline</Badge>;
  if (arr.warnings.some(({ type }) => type === "error")) return <Badge tone="err">Attention</Badge>;
  return arr.warnings.length > 0 || arr.stuckCount > 0 ? (
    <Badge tone="warn">Attention</Badge>
  ) : (
    <Badge tone="ok">Online</Badge>
  );
}

function ArrRow({ arr }: { arr: ArrStatus }) {
  return (
    <ServiceRow
      name={arr.name}
      badge={<ArrBadge arr={arr} />}
      problems={[
        arr.error,
        arr.stuckCount > 0 && `${arr.stuckCount} stuck of ${arr.queueCount} queued`,
        ...arr.warnings.map(({ message }) => message),
      ]}
    />
  );
}

function DecypharrRow({ decypharr: { online, mountOk, error } }: { decypharr: DecypharrStatus }) {
  const isMountBroken = mountOk === false;
  return (
    <ServiceRow
      name="Decypharr"
      badge={
        <Badge tone={online && !isMountBroken ? "ok" : "err"}>
          {!online ? "Offline" : isMountBroken ? "Mount error" : "Online"}
        </Badge>
      }
      problems={[error]}
    />
  );
}

function Pipeline({ status }: { status: MediaStatus }) {
  const { jellyseerr, radarr, sonarr, decypharr } = status;
  if (!jellyseerr && !radarr && !sonarr && !decypharr) return null;
  return (
    <Subsection label="Pipeline">
      <List>
        {jellyseerr && <JellyseerrRow jellyseerr={jellyseerr} />}
        {radarr && <ArrRow arr={radarr} />}
        {sonarr && <ArrRow arr={sonarr} />}
        {decypharr && <DecypharrRow decypharr={decypharr} />}
      </List>
    </Subsection>
  );
}

function ScanButton() {
  const { busy, run } = useAction();
  const scan = () =>
    void run(async () => {
      await api.post("scan");
      return "Jellyfin library scan triggered";
    }, "Scan failed");
  return (
    <Button size="sm" icon={RefreshCw} spinning={busy} disabled={busy} onPress={scan}>
      Scan library
    </Button>
  );
}

function MediaCard() {
  const { data, error } = usePolling(getStatus, REFRESH_MS);
  const canControl = useCanControl(PLUGIN_ID);
  const sessions = data?.jellyfin.activeSessions ?? [];

  return (
    <Card
      icon={Tv}
      title="Media"
      error={error ?? data?.jellyfin.error}
      action={canControl && data?.jellyfin.online && <ScanButton />}
    >
      {data ? (
        <>
          <MediaStats status={data} />
          <Subsection label={`Now playing (${sessions.length})`}>
            {sessions.length > 0 ? (
              <List>
                {sessions.map((session) => (
                  <SessionRow key={session.id} session={session} />
                ))}
              </List>
            ) : (
              <Text color="muted" size={13}>
                No active Jellyfin streams right now.
              </Text>
            )}
          </Subsection>
          <Pipeline status={data} />
        </>
      ) : (
        !error && <CardSkeleton stats rows={3} />
      )}
    </Card>
  );
}

function MediaTile() {
  const { data } = usePolling(getStatus, REFRESH_MS);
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

const styles = StyleSheet.create({
  session: { gap: 8 },
});
