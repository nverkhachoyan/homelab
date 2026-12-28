import type { ActivityCategory, ActivityEntry } from "../../server/types.js";

const DEFAULT_LIMIT = 100;

export interface ActivityQuery {
  q?: string;
  category?: ActivityCategory;
  limit?: number;
}

const SOURCE_LABELS: Record<string, string> = {
  "homekit-thermostat": "Thermostat",
  "vangogh-diffuser": "Diffuser",
  matter: "Matter",
  frigate: "Cameras",
  "nut-ups": "UPS",
  unifi: "Network",
  sunpower: "Solar",
  kubernetes: "Kubernetes",
  "proxmox-ve": "Proxmox",
  "proxmox-backup": "Backups",
  media: "Media",
  alexa: "Echo",
  system: "System",
  http: "API",
  mcp: "MCP",
};

export function describeSource({ source, detail }: ActivityEntry): string {
  return [SOURCE_LABELS[source] ?? source, detail].filter(Boolean).join(" · ");
}

export function activityPath({ q, category, limit = DEFAULT_LIMIT }: ActivityQuery = {}): string {
  const params = [`limit=${limit}`];
  if (category) params.push(`category=${category}`);
  if (q) params.push(`q=${encodeURIComponent(q)}`);
  return `/api/activity?${params.join("&")}`;
}

/** Matches the way the server does, to have something to show until it answers. */
export function filterActivity(
  events: ActivityEntry[],
  { q = "", category }: ActivityQuery,
): ActivityEntry[] {
  const needle = q.toLowerCase();
  return events.filter(
    (entry) =>
      (!category || entry.category === category) &&
      `${entry.title}\n${entry.detail ?? ""}`.toLowerCase().includes(needle),
  );
}
