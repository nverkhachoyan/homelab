interface CardSkeletonProps {
  /** Number of list rows to render. */
  rows?: number;
  /** Show a 3-column stats header skeleton above the rows. */
  stats?: boolean;
}

export function CardSkeleton({ rows = 2, stats = false }: CardSkeletonProps) {
  return (
    <div className="skeleton-stack" role="status" aria-busy="true" aria-label="Loading">
      {stats && (
        <div className="skeleton-stats">
          <div className="skeleton-stack">
            <div className="skeleton" style={{ height: 10, width: "55%" }} />
            <div className="skeleton" style={{ height: 22, width: "75%" }} />
          </div>
          <div className="skeleton-stack">
            <div className="skeleton" style={{ height: 10, width: "50%" }} />
            <div className="skeleton" style={{ height: 22, width: "68%" }} />
          </div>
          <div className="skeleton-stack">
            <div className="skeleton" style={{ height: 10, width: "60%" }} />
            <div className="skeleton" style={{ height: 22, width: "70%" }} />
          </div>
        </div>
      )}
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
        <div key={i} className="skeleton-row">
          <div className="skeleton" style={{ height: 14, width: `${65 - (i % 3) * 10}%` }} />
          <div className="skeleton" style={{ height: 18, width: 52, borderRadius: 999 }} />
        </div>
      ))}
    </div>
  );
}
