import { Boxes } from "lucide-react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  formatTimeAgo,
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
import type { K8sDiskUsage, K8sNodeStatus, K8sPodIssue, K8sStatus } from "./types.js";

const REFRESH_MS = 60_000;

const api = pluginApi("kubernetes");
const getStatus = () => api.get<K8sStatus>("status");

function NodeRow({ node }: { node: K8sNodeStatus }) {
  const healthy = node.ready && node.pressures.length === 0;
  return (
    <ListRow
      title={node.name}
      trailing={
        healthy ? (
          <Badge tone="ok">Ready</Badge>
        ) : (
          <Badge tone="err">{node.ready ? node.pressures.join(", ") : "NotReady"}</Badge>
        )
      }
    >
      <InlineMeters>
        <InlineMeter label="CPU" percent={node.cpuPercent} />
        <InlineMeter label="RAM" percent={node.memoryPercent} />
        <Text color="muted" size={12}>
          {node.podCount}
          {node.podCapacity !== null ? `/${node.podCapacity}` : ""} pods
        </Text>
      </InlineMeters>
    </ListRow>
  );
}

function DiskRow({ disk, warnPercent }: { disk: K8sDiskUsage; warnPercent: number }) {
  const tone =
    disk.usedPercent >= 95 ? "err" : disk.usedPercent >= warnPercent ? "warn" : undefined;
  return (
    <Meter
      label={disk.label}
      detail={`${disk.availGb} GB free of ${disk.totalGb} GB`}
      percent={disk.usedPercent}
      tone={tone}
    />
  );
}

function IssueRow({ issue }: { issue: K8sPodIssue }) {
  return (
    <ListRow
      title={`${issue.namespace}/${issue.name}`}
      detail={`Ready ${issue.ready}${issue.restarts > 0 ? ` · ${issue.restarts} restarts` : ""}`}
      trailing={<Badge tone={issue.alertable ? "err" : "warn"}>{issue.reason}</Badge>}
    />
  );
}

function KubernetesCard() {
  const { data, error } = usePolling(getStatus, REFRESH_MS);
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
            <List>
              {nodes.map((node) => (
                <NodeRow key={node.name} node={node} />
              ))}
            </List>
          )}
          {disks.length > 0 && (
            <Subsection label="Storage">
              {disks.map((disk) => (
                <DiskRow key={disk.path} disk={disk} warnPercent={data.diskWarnPercent} />
              ))}
            </Subsection>
          )}
          {issues.length > 0 && (
            <Subsection label="Pod issues">
              <List>
                {issues.map((issue) => (
                  <IssueRow key={`${issue.namespace}/${issue.name}`} issue={issue} />
                ))}
              </List>
            </Subsection>
          )}
          <Text color="muted" size={12.5}>
            {issues.length === 0
              ? `All ${data.totalPods} pods healthy`
              : `${data.healthyPods} of ${data.totalPods} pods healthy`}
            {` · Updated ${formatTimeAgo(data.updatedAt)}`}
          </Text>
        </>
      ) : (
        !error && !data?.error && <CardSkeleton rows={3} />
      )}
    </Card>
  );
}

function KubernetesTile() {
  const { data } = usePolling(getStatus, REFRESH_MS);
  const issues = data?.issues ?? [];
  const node = data?.nodes[0];
  const peakDisk =
    data && data.disks.length > 0 ? Math.max(...data.disks.map((disk) => disk.usedPercent)) : null;

  const summarize = (): Pick<TileProps, "value" | "tone"> => {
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
