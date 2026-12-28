export interface FrigateEventSummary {
  id: string;
  type: string;
  camera: string;
  label: string;
  subLabel?: string | null;
  receivedAt: string;
  announced: boolean;
}

export interface FrigateSnapshotSummary {
  camera: string;
  label: string;
  version: number;
  receivedAt: string | null;
}

export interface FrigateActivity {
  events: FrigateEventSummary[];
  snapshots: FrigateSnapshotSummary[];
}

export interface FrigateCameraSummary {
  name: string;
  friendlyName: string;
  /** Whether Frigate restreams the camera under its own name, which live video needs. */
  live: boolean;
}

export interface FrigateCameras {
  configured: boolean;
  cameras: FrigateCameraSummary[];
}

export interface FrigateRecordedEvent {
  id: string;
  camera: string;
  label: string;
  subLabel: string | null;
  startTime: string;
  endTime: string | null;
  hasClip: boolean;
  hasSnapshot: boolean;
  thumbnailUrl: string;
  snapshotUrl: string | null;
  clipUrl: string | null;
}

export interface FrigateRecordedEvents {
  events: FrigateRecordedEvent[];
}
