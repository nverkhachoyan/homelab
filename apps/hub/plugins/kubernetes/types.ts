export interface K8sNodeStatus {
  name: string;
  ready: boolean;
  pressures: string[];
  cpuPercent: number | null;
  memoryPercent: number | null;
  memoryUsedGb: number | null;
  memoryTotalGb: number | null;
  podCount: number;
  podCapacity: number | null;
  kubeletVersion: string;
}

export interface K8sPodIssue {
  namespace: string;
  name: string;
  phase: string;
  reason: string;
  restarts: number;
  ready: string;
  /** True when the pod has been unhealthy longer than the deploy grace window. */
  alertable: boolean;
}

export interface K8sDiskUsage {
  label: string;
  path: string;
  usedPercent: number;
  availGb: number;
  totalGb: number;
}

export interface K8sStatus {
  online: boolean;
  error?: string;
  diskWarnPercent: number;
  nodes: K8sNodeStatus[];
  totalPods: number;
  healthyPods: number;
  totalRestarts: number;
  issues: K8sPodIssue[];
  disks: K8sDiskUsage[];
  updatedAt?: string;
}
