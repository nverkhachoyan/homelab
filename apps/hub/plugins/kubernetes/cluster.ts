import { errorMessage, type Logger } from "../../server/sdk.js";
import {
  fetchK8sSnapshot,
  type K8sSettings,
  type K8sSnapshot,
  parseNodes,
  summarizePods,
} from "./client.js";
import type { K8sStatus } from "./types.js";

export class KubernetesMonitor {
  private status: K8sStatus;

  constructor(
    private readonly settings: K8sSettings,
    private readonly log: Logger,
    private readonly fetcher: (settings: K8sSettings) => Promise<K8sSnapshot> = fetchK8sSnapshot,
  ) {
    this.status = {
      online: false,
      diskWarnPercent: settings.diskWarnPercent,
      nodes: [],
      totalPods: 0,
      healthyPods: 0,
      totalRestarts: 0,
      issues: [],
      disks: [],
    };
  }

  getStatus(): K8sStatus {
    return this.status;
  }

  getAlerts(): string[] {
    if (!this.status.updatedAt) return [];
    if (!this.status.online) {
      return [
        this.status.error
          ? `Kubernetes API is unreachable: ${this.status.error}`
          : "Kubernetes API is unreachable.",
      ];
    }

    const alerts: string[] = [];
    for (const node of this.status.nodes) {
      if (!node.ready) alerts.push(`Kubernetes node ${node.name} is NotReady.`);
      for (const pressure of node.pressures) {
        alerts.push(`Kubernetes node ${node.name} has ${pressure}.`);
      }
    }

    for (const disk of this.status.disks) {
      if (disk.usedPercent >= this.settings.diskWarnPercent) {
        alerts.push(
          `Kubernetes ${disk.label} disk is ${disk.usedPercent}% full (${disk.availGb} GB free).`,
        );
      }
    }

    for (const issue of this.status.issues) {
      if (issue.alertable) {
        alerts.push(`Kubernetes pod ${issue.namespace}/${issue.name} is ${issue.reason}.`);
      }
    }

    return alerts;
  }

  async poll(nowMs: number = Date.now()): Promise<void> {
    try {
      const snapshot = await this.fetcher(this.settings);
      const nodes = parseNodes(snapshot.nodes, snapshot.metrics, snapshot.pods);
      const pods = summarizePods(snapshot.pods, nowMs);
      this.status = {
        online: true,
        diskWarnPercent: this.settings.diskWarnPercent,
        nodes,
        ...pods,
        disks: snapshot.disks,
        updatedAt: new Date(nowMs).toISOString(),
      };
    } catch (err) {
      const message = errorMessage(err);
      this.log.warn(`poll failed: ${message}`);
      this.status = {
        ...this.status,
        online: false,
        error: message,
        updatedAt: this.status.updatedAt ?? new Date(nowMs).toISOString(),
      };
    }
  }
}
