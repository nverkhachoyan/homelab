import type { ReactNode } from "react";

export type MeterTone = "ok" | "warn" | "err";

interface MeterProps {
  label: ReactNode;
  detail?: ReactNode;
  percent: number;
  tone?: MeterTone;
}

export function Meter({ label, detail, percent, tone }: MeterProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="meter">
      <div className="meter-head">
        <span className="meter-label">
          <span>{label}</span>
          {detail && <span className="feed-meta">· {detail}</span>}
        </span>
        <span className={`meter-value ${tone ?? ""}`}>{Math.round(percent)}%</span>
      </div>
      <div className="progress-track">
        <div className={`progress-fill ${tone ?? ""}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

interface InlineMeterProps {
  label: string;
  percent: number | null;
  warnAt?: number;
  errAt?: number;
}

export function InlineMeter({ label, percent, warnAt = 80, errAt = 95 }: InlineMeterProps) {
  const tone =
    percent === null
      ? undefined
      : percent >= errAt
        ? "err"
        : percent >= warnAt
          ? "warn"
          : undefined;
  return (
    <span className="inline-meter">
      <span>
        {label} {percent === null ? "—" : `${Math.round(percent)}%`}
      </span>
      {percent !== null && (
        <span className="inline-meter-bar" aria-hidden="true">
          <span className={tone} style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
        </span>
      )}
    </span>
  );
}
