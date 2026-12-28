import { ArrowDown, ArrowUp, type LucideIcon, Router } from "lucide-react-native";
import { StyleSheet, View } from "react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  formatBitrate,
  formatTimeAgo,
  formatUptime,
  Icon,
  type PluginUi,
  pluginApi,
  Stat,
  StatRow,
  Text,
  Tile,
  usePolling,
  useTheme,
} from "../../client/sdk";
import type { NetworkStatus } from "./types.js";

const REFRESH_MS = 15_000;

const api = pluginApi("unifi");
const getStatus = () => api.get<NetworkStatus>("status");

function NetworkBadge({ status }: { status: NetworkStatus }) {
  if (!status.online) return <Badge tone="err">Router unreachable</Badge>;
  return status.internetUp ? (
    <Badge tone="ok">Internet up</Badge>
  ) : (
    <Badge tone="err">Internet down</Badge>
  );
}

function formatPercent(value: number | null | undefined): string {
  return value == null ? "—" : `${Math.round(value)}%`;
}

interface RateProps {
  icon: LucideIcon;
  label: string;
  bps: number | null | undefined;
}

function Rate({ icon, label, bps }: RateProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.rate}>
      <Icon icon={icon} size={13} color={colors.muted} />
      <Text
        aria-label={`${label} ${formatBitrate(bps)}`}
        weight="600"
        numberOfLines={1}
        style={styles.rateText}
      >
        {formatBitrate(bps)}
      </Text>
    </View>
  );
}

function NetworkStats({ status }: { status: NetworkStatus }) {
  const { router, speedtest, internetUptimeSeconds } = status;
  const details = [
    router?.name,
    `CPU ${formatPercent(router?.cpuPercent)}`,
    `Memory ${formatPercent(router?.memoryPercent)}`,
    internetUptimeSeconds != null && `Internet up ${formatUptime(internetUptimeSeconds)}`,
  ];
  return (
    <>
      <StatRow>
        <Stat
          label="Traffic"
          value={
            <View>
              <Rate icon={ArrowDown} label="Download" bps={status.downloadBps} />
              <Rate icon={ArrowUp} label="Upload" bps={status.uploadBps} />
            </View>
          }
        />
        <Stat
          label="Latency"
          value={status.latencyMs == null ? "—" : `${status.latencyMs} ms`}
          detail={status.isp}
        />
        <Stat
          label="Devices"
          value={status.totalClients ?? "—"}
          detail={`${status.wifiClients ?? "—"} Wi-Fi · ${status.wiredClients ?? "—"} wired`}
        />
      </StatRow>
      <Text color="muted" size={12.5}>
        {details.filter(Boolean).join(" · ")}
      </Text>
      {speedtest && (
        <Text color="muted" size={12.5}>
          {`Speed test: ${speedtest.downloadMbps} Mbps down, ${speedtest.uploadMbps} Mbps up · ${formatTimeAgo(speedtest.ranAt)}`}
        </Text>
      )}
    </>
  );
}

function NetworkCard() {
  const { data, error } = usePolling(getStatus, REFRESH_MS);
  return (
    <Card
      icon={Router}
      title="Network"
      error={error ?? data?.error}
      action={data && <NetworkBadge status={data} />}
    >
      {data?.online && <NetworkStats status={data} />}
      {!data && !error && <CardSkeleton stats rows={1} />}
    </Card>
  );
}

function NetworkTile() {
  const { data } = usePolling(getStatus, REFRESH_MS);
  const isUp = data?.online && data.internetUp;
  return (
    <Tile
      icon={Router}
      label="Network"
      value={!data ? "—" : isUp ? "Online" : data.online ? "Internet down" : "Unreachable"}
      detail={data?.online && `${data.totalClients ?? "—"} devices · ${data.latencyMs ?? "—"} ms`}
      tone={data && !isUp ? "err" : undefined}
    />
  );
}

export default {
  icon: Router,
  section: "system",
  cards: [NetworkCard],
  tiles: [NetworkTile],
} satisfies PluginUi;

const styles = StyleSheet.create({
  rate: { flexDirection: "row", alignItems: "center", gap: 4 },
  rateText: { flexShrink: 1, lineHeight: 20, fontVariant: ["tabular-nums"] },
});
