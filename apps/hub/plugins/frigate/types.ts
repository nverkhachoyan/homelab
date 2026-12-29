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
  /** Width divided by height, or null if Frigate has not said. */
  aspectRatio: number | null;
  /** The live streams to choose from, best first. */
  streams: FrigateLiveStream[];
  /** Whether the camera has a speaker to talk through. */
  talk: boolean;
  /** Whether Frigate is receiving pictures, or null if it did not say. */
  online: boolean | null;
}

export interface FrigateLiveStream {
  name: string;
  label: string;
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

/** Times in seconds since 1970. */
export interface RecordedRange {
  start: number;
  end: number;
  /** How long its video plays, which differs a little where Frigate's segments overlap. */
  length?: number;
}

export interface FrigateRecordings {
  ranges: RecordedRange[];
}

/** An hour on the clock that has video. */
export interface RecordedHour {
  hour: number;
  /** Seconds of video. */
  seconds: number;
  events: number;
}

export interface RecordedDay {
  /** Such as 2026-12-24, in the time zone that was asked for. */
  day: string;
  hours: RecordedHour[];
}

/** The days that have video, oldest first. */
export interface FrigateRecordedDays {
  days: RecordedDay[];
}

/** A small, silent video of about an hour in which a second is a second on the clock. */
export interface PreviewVideo {
  start: number;
  end: number;
  /** Below the camera's `previews/`. */
  file: string;
}

export interface PreviewFrame {
  time: number;
  file: string;
}

/** What to show while scrubbing. Videos are made every hour, and frames fill in until then. */
export interface FrigatePreviews {
  videos: PreviewVideo[];
  frames: PreviewFrame[];
}
