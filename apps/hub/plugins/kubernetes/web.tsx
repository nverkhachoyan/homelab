import { Boxes } from "lucide-react";
import {
  Badge,
  Card,
  formatTimeAgo,
  type PluginUi,
  pluginApi,
  Tile,
  usePolling,
} from "../../web/sdk";
import type { K8sDiskUsage, K8sNodeStatus, K8sPodIssue, K8sStatus } from "./types.js";

const getStatus = () => pluginApi("kubernetes").get<K8sStatus>("status");

const showPercent = (value: number | null) => (value === null ? "—" : `${value}%`);

function NodeRow({ node }: { node: K8sNodeStatus }) {
  const healthy = node.ready && node.pressures.length === 0;
  return (
    <div className="feed-item">
      <div className="feed-main">
        <span className="feed-text">{node.name}</span>
        <span className="feed-meta">
          CPU {showPercent(node.cpuPercent)} · RAM {showPercent(node.memoryPercent)}
          {node.memoryUsedGb !== null && node.memoryTotalGb !== null
            ? ` (${node.memoryUsedGb}/${node.memoryTotalGb} GB)`
            : ""}
          {" · "}
          {node.podCount}
          {node.podCapacity !== null ? `/${node.podCapacity}` : ""} pods
        </span>
      </div>
      {healthy ? (
        <Badge tone="ok">Ready</Badge>
      ) : (
        <Badge tone="err">{!node.ready ? "NotReady" : node.pressures.join(", ")}</Badge>
      )}
    </div>
  );
}

function DiskRow({ disk, warnPercent }: { disk: K8sDiskUsage; warnPercent: number }) {
  const tone =
    disk.usedPercent >= 95 ? "err" : disk.usedPercent >= warnPercent ? "warn" : undefined;
  return (
    <div>
      <div className="session-top">
        <span>
          {disk.label}
          <span className="feed-meta">
            {" "}
            · {disk.availGb} GB free of {disk.totalGb} GB
          </span>
        </span>
        <span style={tone && { color: `var(--${tone})` }}>{disk.usedPercent}%</span>
      </div>
      <div className="progress-track">
        <div
          className="progress-fill"
          style={{
            width: `${Math.min(disk.usedPercent, 100)}%`,
            background: tone && `var(--${tone})`,
          }}
        />
      </div>
    </div>
  );
}

function IssueRow({ issue }: { issue: K8sPodIssue }) {
  return (
    <div className="feed-item">
      <div className="feed-main">
        <span className="feed-text">
          {issue.namespace}/{issue.name}
        </span>
        <span className="feed-meta">
          Ready {issue.ready}
          {issue.restarts > 0 ? ` · ${issue.restarts} restarts` : ""}
        </span>
      </div>
      <Badge tone={issue.alertable ? "err" : "warn"}>{issue.reason}</Badge>
    </div>
  );
}

function KubernetesCard() {
  const { data, error } = usePolling(getStatus, 60_000);
  const nodes = data?.nodes ?? [];
  const issues = data?.issues ?? [];
  const disks = data?.disks ?? [];

  const badge = () => {
    if (!data?.updatedAt) return null;
    if (!data.online) return <Badge tone="err">Offline</Badge>;
    if (issues.length > 0) {
      return (
        <Badge tone={issues.some((i) => i.alertable) ? "err" : "warn"}>
          {issues.length} {issues.length === 1 ? "issue" : "issues"}
        </Badge>
      );
    }
    return (
      <Badge tone="ok">
        {data.healthyPods}/{data.totalPods} pods
      </Badge>
    );
  };

  return (
    <Card icon={Boxes} title="Kubernetes" error={error ?? data?.error} action={badge()}>
      {data?.updatedAt ? (
        <>
          {nodes.length > 0 && (
            <div className="feed-list">
              {nodes.map((node) => (
                <NodeRow key={node.name} node={node} />
              ))}
            </div>
          )}
          {disks.length > 0 && (
            <div className="subsection">
              <span className="sub-label">Storage</span>
              {disks.map((disk) => (
                <DiskRow key={disk.path} disk={disk} warnPercent={data.diskWarnPercent} />
              ))}
            </div>
          )}
          {issues.length > 0 && (
            <div className="subsection">
              <span className="sub-label">Pod issues</span>
              <div className="feed-list">
                {issues.map((issue) => (
                  <IssueRow key={`${issue.namespace}/${issue.name}`} issue={issue} />
                ))}
              </div>
            </div>
          )}
          <div className="control-sub">
            {issues.length === 0
              ? `All ${data.totalPods} pods healthy`
              : `${data.healthyPods} of ${data.totalPods} pods healthy`}
            {` · Updated ${formatTimeAgo(data.updatedAt)}`}
          </div>
        </>
      ) : (
        !error && !data?.error && <p className="empty">Waiting for Kubernetes status…</p>
      )}
    </Card>
  );
}

function KubernetesTile() {
  const { data } = usePolling(getStatus, 60_000);
  const issues = data?.issues ?? [];
  const node = data?.nodes[0];
  const peakDisk =
    data && data.disks.length > 0 ? Math.max(...data.disks.map((disk) => disk.usedPercent)) : null;

  const summarize = (): Pick<Parameters<typeof Tile>[0], "value" | "tone"> => {
    if (!data?.updatedAt) return { value: "—" };
    if (!data.online) return { value: "Offline", tone: "err" };
    if (data.nodes.some((n) => !n.ready || n.pressures.length > 0)) {
      return { value: "Node alert", tone: "err" };
    }
    if (issues.length > 0) {
      return {
        value: `${issues.length} pod ${issues.length === 1 ? "issue" : "issues"}`,
        tone: issues.some((i) => i.alertable) ? "err" : "warn",
      };
    }
    const diskHigh = peakDisk !== null && peakDisk >= data.diskWarnPercent;
    return {
      value: `${data.healthyPods}/${data.totalPods} pods`,
      tone: diskHigh ? "warn" : undefined,
    };
  };

  const detail =
    peakDisk !== null && data && peakDisk >= data.diskWarnPercent
      ? `Root disk ${peakDisk}%`
      : node?.cpuPercent != null && node.memoryPercent != null
        ? `CPU ${node.cpuPercent}% · RAM ${node.memoryPercent}%`
        : undefined;

  return <Tile icon={Boxes} label="Kubernetes" detail={detail} {...summarize()} />;
}

export default {
  icon: Boxes,
  section: "system",
  cards: [KubernetesCard],
  tiles: [KubernetesTile],
} satisfies PluginUi;
