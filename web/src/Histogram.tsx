import type { Bucket, Level } from "./api";

const ORDER: Level[] = ["error", "warn", "info", "debug"];

/** Stacked bars per time bucket, errors at the bottom so they're easy to compare. */
export function Histogram({ buckets, size, onSelect }: { buckets: Bucket[]; size: number; onSelect?: (from: number, to: number) => void }) {
  const totals = buckets.map((b) => ORDER.reduce((n, l) => n + b[l], 0));
  const max = Math.max(1, ...totals);
  const errors = buckets.reduce((n, b) => n + b.error, 0);
  const all = totals.reduce((a, b) => a + b, 0);
  return (
    <figure className="histogram">
      <figcaption>
        <span>{all.toLocaleString()} lines</span>
        <span className="err">{errors.toLocaleString()} errors{all ? ` (${((100 * errors) / all).toFixed(1)}%)` : ""}</span>
      </figcaption>
      <div className="bars" role="img" aria-label="Log volume over time by level">
        {buckets.map((b, i) => (
          <button
            key={b.t}
            className="col"
            title={`${new Date(b.t).toLocaleTimeString()}: ${totals[i]} lines, ${b.error} errors, ${b.warn} warnings`}
            onClick={() => onSelect?.(b.t, b.t + size)}
            type="button"
          >
            {ORDER.map((l) =>
              b[l] ? <span key={l} className={`seg ${l}`} style={{ height: `${(100 * b[l]) / max}%` }} /> : null,
            )}
          </button>
        ))}
      </div>
      <div className="axis">
        <span>{buckets[0] ? new Date(buckets[0].t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
        <span>now</span>
      </div>
    </figure>
  );
}
