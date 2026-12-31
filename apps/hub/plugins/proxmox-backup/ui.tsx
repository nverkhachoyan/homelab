import { DatabaseBackup } from "lucide-react-native";
import {
  Badge,
  Card,
  CardSkeleton,
  formatTimeAgo,
  List,
  ListRow,
  type PluginUi,
  pluginApi,
  Text,
  usePolling,
} from "../../client/sdk";
import type { BackupStatus, VmBackup } from "./types.js";

function VmBadge({ vm }: { vm: VmBackup }) {
  if (vm.failedVerification) return <Badge tone="err">Damaged</Badge>;
  return vm.stale ? <Badge tone="warn">Overdue</Badge> : <Badge tone="ok">Backed up</Badge>;
}

function describeUsage({ usedBytes, totalBytes }: BackupStatus): string | null {
  if (usedBytes === null || !totalBytes) return null;
  const toGb = (bytes: number) => Math.round(bytes / 1e9);
  return `${toGb(usedBytes)} of ${toGb(totalBytes)} GB used`;
}

const REFRESH_MS = 60_000;

const api = pluginApi("proxmox-backup");
const getStatus = () => api.get<BackupStatus>("status");

function BackupsCard() {
  const { data, error } = usePolling(getStatus, REFRESH_MS);
  const usage = data && describeUsage(data);

  return (
    <Card
      icon={DatabaseBackup}
      title="Backups"
      error={error ?? data?.error}
      action={usage && <Badge tone="muted">{usage}</Badge>}
    >
      {!data && !error ? (
        <CardSkeleton rows={2} />
      ) : data && data.vms.length > 0 ? (
        <List>
          {data.vms.map((vm) => (
            <ListRow
              key={vm.id}
              title={vm.name}
              detail={`${formatTimeAgo(vm.latestAt)} · ${vm.count} saved`}
              trailing={<VmBadge vm={vm} />}
            />
          ))}
        </List>
      ) : (
        !error &&
        !data?.error && (
          <Text color="muted" size={13}>
            No finished backups yet.
          </Text>
        )
      )}
    </Card>
  );
}

export default {
  label: "Proxmox Backups",
  icon: DatabaseBackup,
  section: "system",
  cards: [BackupsCard],
} satisfies PluginUi;
