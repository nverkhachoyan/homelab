import { Camera, ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Badge,
  Card,
  formatTimeAgo,
  type PluginUi,
  pluginApi,
  Tile,
  usePolling,
} from "../../web/sdk";
import type { FrigateActivity, FrigateSnapshotSummary } from "./types.js";
import "./frigate.css";

const api = pluginApi("frigate");
const getActivity = () => api.get<FrigateActivity>("activity");
const TOPIC = { topic: "frigate" };
const REFRESH_MS = 60_000;

function snapshotUrl({ camera, label, version }: FrigateSnapshotSummary): string {
  const path = [camera, label].map(encodeURIComponent).join("/");
  return api.url(`snapshots/${path}?v=${version}`);
}

function Snapshot({ snapshot, onOpen }: { snapshot: FrigateSnapshotSummary; onOpen(): void }) {
  const { camera, label, receivedAt } = snapshot;
  const url = snapshotUrl(snapshot);
  return (
    <button type="button" className="snapshot" onClick={onOpen}>
      <span className="snapshot-frame">
        <img src={url} alt={`Latest ${label} seen by the ${camera} camera`} loading="lazy" />
      </span>
      <span className="snapshot-label">{label}</span>
      <span className="feed-meta">
        {camera} · {receivedAt ? formatTimeAgo(receivedAt) : "Earlier"}
      </span>
    </button>
  );
}

function SnapshotLightbox({
  snapshots,
  index,
  onChange,
  onClose,
}: {
  snapshots: FrigateSnapshotSummary[];
  index: number;
  onChange(next: number): void;
  onClose(): void;
}) {
  const snapshot = snapshots[index];
  const hasMultiple = snapshots.length > 1;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (hasMultiple && event.key === "ArrowLeft") {
        onChange((index - 1 + snapshots.length) % snapshots.length);
      } else if (hasMultiple && event.key === "ArrowRight") {
        onChange((index + 1) % snapshots.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasMultiple, index, snapshots.length, onChange, onClose]);

  if (!snapshot) return null;
  const url = snapshotUrl(snapshot);

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${snapshot.label} snapshot from ${snapshot.camera}`}
    >
      <button type="button" className="lightbox-scrim" aria-label="Close" onClick={onClose} />
      <div className="lightbox-panel">
        <div className="lightbox-header">
          <div className="lightbox-meta">
            <span className="lightbox-title">
              {snapshot.camera} · {snapshot.label}
            </span>
            <span className="feed-meta">
              {snapshot.receivedAt ? formatTimeAgo(snapshot.receivedAt) : "Earlier"}
              {hasMultiple ? ` · ${index + 1} of ${snapshots.length}` : ""}
            </span>
          </div>
          <div className="lightbox-actions">
            {hasMultiple && (
              <>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Previous snapshot"
                  onClick={() => onChange((index - 1 + snapshots.length) % snapshots.length)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Next snapshot"
                  onClick={() => onChange((index + 1) % snapshots.length)}
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="icon-btn"
              aria-label="Open raw snapshot in new tab"
            >
              <ExternalLink size={15} />
            </a>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="lightbox-media">
          <img
            className="lightbox-img"
            src={url}
            alt={`Latest ${snapshot.label} seen by the ${snapshot.camera} camera`}
          />
        </div>
      </div>
    </div>
  );
}

function FrigateCard() {
  const { data, error } = usePolling(getActivity, REFRESH_MS, TOPIC);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const events = data?.events ?? [];
  const snapshots = data?.snapshots ?? [];

  return (
    <>
      <Card
        icon={Camera}
        title="Frigate"
        error={error}
        action={<Badge tone="muted">{events.length} recent</Badge>}
      >
        {snapshots.length > 0 && (
          <div className="snapshot-grid">
            {snapshots.map((snapshot, index) => (
              <Snapshot
                key={`${snapshot.camera}/${snapshot.label}`}
                snapshot={snapshot}
                onOpen={() => setLightboxIndex(index)}
              />
            ))}
          </div>
        )}
        {events.length > 0 ? (
          <div className="feed-list">
            {events.slice(0, 10).map((event) => (
              <div key={`${event.id}-${event.receivedAt}`} className="feed-item">
                <div className="feed-main">
                  <span className="feed-text">
                    <strong>{event.camera}</strong> · {event.label}
                    {event.subLabel ? ` (${event.subLabel})` : ""}
                  </span>
                  <span className="feed-meta">{formatTimeAgo(event.receivedAt)}</span>
                </div>
                {event.announced && <Badge tone="ok">Announced</Badge>}
              </div>
            ))}
          </div>
        ) : (
          <p className="empty">New doorbell rings and detections will appear here.</p>
        )}
      </Card>
      {lightboxIndex !== null && (
        <SnapshotLightbox
          snapshots={snapshots}
          index={lightboxIndex}
          onChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}

function CameraTile() {
  const { data } = usePolling(getActivity, REFRESH_MS, TOPIC);
  const latest = data?.events[0];
  return (
    <Tile
      icon={Camera}
      label="Cameras"
      value={data ? <span className="snapshot-label">{latest?.label ?? "Quiet"}</span> : "—"}
      detail={
        latest
          ? `${latest.camera} · ${formatTimeAgo(latest.receivedAt)}`
          : data && "No new activity"
      }
    />
  );
}

export default {
  icon: Camera,
  section: "cameras",
  cards: [FrigateCard],
  tiles: [CameraTile],
} satisfies PluginUi;
