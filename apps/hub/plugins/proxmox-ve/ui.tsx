import { Server } from "lucide-react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  InlineMeter,
  InlineMeters,
  List,
  ListRow,
  Meter,
  type PluginUi,
  pluginApi,
  Subsection,
  Text,
  Tile,
  type TileProps,
  usePolling,
} from "../../client/sdk";
import type { PveNode, PveStatus, PveStorage } from "./types.js";

const REFRESH_MS = 60_000;

const api = pluginApi("proxmox-ve");
const getStatus = () => api.get<PveStatus>("status");

function NodeRow({ node, warnPercent }: { node: PveNode; warnPercent: number }) {
  return (
    <ListRow
      title={node.name}
      trailing={node.online ? <Badge tone="ok">Online</Badge> : <Badge tone="err">Offline</Badge>}
    >
      {node.online && (
        <InlineMeters>
          <InlineMeter label="CPU" percent={node.cpuPercent} />
          <InlineMeter label="RAM" percent={node.memoryPercent} />
          <InlineMeter label="Disk" percent={node.diskPercent} warnAt={warnPercent} />
        </InlineMeters>
      )}
    </ListRow>
  );
}

function StorageRow({ storage, warnPercent }: { storage: PveStorage; warnPercent: number }) {
  const tone =
    storage.usedPercent >= 95 ? "err" : storage.usedPercent >= warnPercent ? "warn" : undefined;
  return (
    <Meter
      label={storage.storage}
      detail={storage.shared ? "shared" : storage.node}
      percent={storage.usedPercent}
      tone={tone}
    />
  );
}

function ProxmoxCard() {
  const { data, error } = usePolling(getStatus, REFRESH_MS);
  const nodes = data?.nodes ?? [];
  const storages = data?.storages ?? [];
  const onlineCount = nodes.filter((node) => node.online).length;

  return (
    <Card
      icon={Server}
      title="Proxmox"
      error={error ?? data?.error}
      action={
        nodes.length > 0 && (
          <Badge tone={onlineCount === nodes.length ? "ok" : "err"}>
            {onlineCount}/{nodes.length} online
          </Badge>
        )
      }
    >
      {!data && !error ? (
        <CardSkeleton rows={3} />
      ) : data && nodes.length > 0 ? (
        <List>
          {nodes.map((node) => (
            <NodeRow key={node.name} node={node} warnPercent={data.diskWarnPercent} />
          ))}
        </List>
      ) : (
        !error &&
        !data?.error && (
          <Text color="muted" size={13}>
            No nodes found yet.
          </Text>
        )
      )}
      {data && storages.length > 0 && (
        <Subsection label="Storage">
          {storages.map((storage) => (
            <StorageRow key={storage.id} storage={storage} warnPercent={data.diskWarnPercent} />
          ))}
        </Subsection>
      )}
    </Card>
  );
}

function ProxmoxTile() {
  const { data } = usePolling(getStatus, REFRESH_MS);
  const nodes = data?.nodes ?? [];
  const offline = nodes.filter((node) => !node.online).length;
  const diskPercents = [
    ...nodes.flatMap((node) => (node.diskPercent === null ? [] : [node.diskPercent])),
    ...(data?.storages ?? []).map((storage) => storage.usedPercent),
  ];
  const peakDisk = diskPercents.length > 0 ? Math.max(...diskPercents) : null;

  const summarize = (): Pick<TileProps, "value" | "tone"> => {
    if (!data) return { value: "—" };
    if (!data.online) return { value: "Offline", tone: "err" };
    if (offline) return { value: `${offline} offline`, tone: "err" };
    const full = peakDisk !== null && peakDisk >= data.diskWarnPercent;
    return { value: `${nodes.length}/${nodes.length} nodes`, tone: full ? "warn" : undefined };
  };
  return (
    <Tile
      icon={Server}
      label="Proxmox"
      detail={peakDisk !== null && `Peak disk ${peakDisk}%`}
      {...summarize()}
    />
  );
}

export default {
  icon: Server,
  section: "system",
  cards: [ProxmoxCard],
  tiles: [ProxmoxTile],
} satisfies PluginUi;
