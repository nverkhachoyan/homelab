export interface PveNode {
  name: string;
  online: boolean;
  cpuPercent: number | null;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  memoryPercent: number | null;
  diskUsedBytes: number;
  diskTotalBytes: number;
  diskPercent: number | null;
  uptimeSeconds: number | null;
}

export interface PveStorage {
  id: string;
  node: string;
  storage: string;
  usedBytes: number;
  totalBytes: number;
  usedPercent: number;
  status: string;
  shared: boolean;
}

export interface PveStatus {
  online: boolean;
  error?: string;
  nodes: PveNode[];
  storages: PveStorage[];
  diskWarnPercent: number;
}
