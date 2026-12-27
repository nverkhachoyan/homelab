import { Activity } from "lucide-react";
import { useState } from "react";
import type { ActivityCategory, ActivityEntry } from "../../server/types.js";
import { hubApi } from "../api";
import { usePolling } from "../hooks/usePolling";
import { formatTimeAgo } from "../lib/format";
import { Badge } from "./Badge";
import { Card } from "./Card";

const POLL_MS = 30_000;
const INITIAL_VISIBLE = 8;

type Filter = "all" | ActivityCategory;

const FILTERS: ReadonlyArray<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "home", label: "Home" },
  { id: "security", label: "Security" },
  { id: "system", label: "System" },
  { id: "notify", label: "Notify" },
];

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

function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const meta = [sourceLabel(entry.source), entry.detail].filter(Boolean).join(" · ");
  return (
    <div className="feed-item">
      <div className="activity-row-main">
        <span className={`dot ${entry.tone}`} aria-hidden="true" />
        <div className="feed-main">
          <span className="feed-text">{entry.title}</span>
          <span className="feed-meta">{meta}</span>
        </div>
      </div>
      <span className="activity-time" title={new Date(entry.timestamp).toLocaleString()}>
        {formatTimeAgo(entry.timestamp)}
      </span>
    </div>
  );
}

export function ActivityCard() {
  const { data, error } = usePolling(hubApi.getActivity, POLL_MS, { topic: "activity" });
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState(false);

  const allEvents = data?.events ?? [];
  const filtered =
    filter === "all" ? allEvents : allEvents.filter((entry) => entry.category === filter);
  const visible = expanded ? filtered : filtered.slice(0, INITIAL_VISIBLE);

  return (
    <Card
      icon={Activity}
      title="Recent activity"
      error={error}
      action={
        allEvents.length > 0 && (
          <Badge tone="muted">
            {filtered.length} {filtered.length === 1 ? "event" : "events"}
          </Badge>
        )
      }
    >
      <div className="chip-row" role="tablist" aria-label="Filter activity by category">
        {FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={`chip${filter === id ? " active" : ""}`}
            onClick={() => {
              setFilter(id);
              setExpanded(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {visible.length > 0 ? (
        <>
          <div className="feed-list">
            {visible.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} />
            ))}
          </div>
          {filtered.length > INITIAL_VISIBLE && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? "Show less" : `Show all (${filtered.length})`}
            </button>
          )}
        </>
      ) : (
        !error && (
          <p className="empty">
            {filter === "all" ? "No activity recorded yet." : `No ${filter} activity recorded yet.`}
          </p>
        )
      )}
    </Card>
  );
}
