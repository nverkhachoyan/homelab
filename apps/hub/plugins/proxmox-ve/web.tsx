import { Server } from "lucide-react";
import {
  Badge,
  Card,
  CardSkeleton,
  InlineMeter,
  Meter,
  type PluginUi,
  pluginApi,
  Tile,
  usePolling,
} from "../../web/sdk";
import type { PveNode, PveStatus, PveStorage } from "./types.js";

const getStatus = () => pluginApi("proxmox-ve").get<PveStatus>("status");

function NodeRow({ node, warnPercent }: { node: PveNode; warnPercent: number }) {
  return (
    <div className="feed-item">
      <div className="feed-main">
        <span className="feed-text">{node.name}</span>
        {node.online && (
          <div className="inline-meters">
            <InlineMeter label="CPU" percent={node.cpuPercent} />
            <InlineMeter label="RAM" percent={node.memoryPercent} />
            <InlineMeter label="Disk" percent={node.diskPercent} warnAt={warnPercent} />
          </div>
        )}
      </div>
      {node.online ? <Badge tone="ok">Online</Badge> : <Badge tone="err">Offline</Badge>}
    </div>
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
  const { data, error } = usePolling(getStatus, 60_000);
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
        <div className="feed-list">
          {nodes.map((node) => (
            <NodeRow key={node.name} node={node} warnPercent={data.diskWarnPercent} />
          ))}
        </div>
      ) : (
        !error && !data?.error && <p className="empty">No nodes found yet.</p>
      )}
      {data && storages.length > 0 && (
        <div className="subsection">
          <span className="sub-label">Storage</span>
          {storages.map((storage) => (
            <StorageRow key={storage.id} storage={storage} warnPercent={data.diskWarnPercent} />
          ))}
        </div>
      )}
    </Card>
  );
}

function ProxmoxTile() {
  const { data } = usePolling(getStatus, 60_000);
  const nodes = data?.nodes ?? [];
  const offline = nodes.filter((node) => !node.online).length;
  const diskPercents = [
    ...nodes.flatMap((node) => (node.diskPercent === null ? [] : [node.diskPercent])),
    ...(data?.storages ?? []).map((storage) => storage.usedPercent),
  ];
  const peakDisk = diskPercents.length > 0 ? Math.max(...diskPercents) : null;

  const summarize = (): Pick<Parameters<typeof Tile>[0], "value" | "tone"> => {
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
