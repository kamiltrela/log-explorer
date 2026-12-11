import { useCallback, useEffect, useRef, useState } from "react";
import { api, LEVELS, params, type Bucket, type Filters, type Level, type Log, type Service } from "./api";
import { Histogram } from "./Histogram";
import { LogRow } from "./LogRow";

const RANGES = [
  { label: "15m", ms: 15 * 60_000 },
  { label: "1h", ms: 3600_000 },
  { label: "6h", ms: 6 * 3600_000 },
  { label: "24h", ms: 24 * 3600_000 },
  { label: "7d", ms: 7 * 24 * 3600_000 },
];

function fromUrl(): Filters {
  const p = new URLSearchParams(location.search);
  const list = (k: string) => (p.get(k) ? p.get(k)!.split(",") : []);
  return {
    services: list("services"),
    levels: list("levels") as Level[],
    q: p.get("q") ?? "",
    range: Number(p.get("range")) || 3600_000,
  };
}

export function App() {
  const [filters, setFilters] = useState<Filters>(fromUrl);
  const [query, setQuery] = useState(filters.q);
  const [logs, setLogs] = useState<Log[]>([]);
  const [hist, setHist] = useState<{ size: number; buckets: Bucket[] } | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [window, setWindow] = useState<{ from: number; to: number } | null>(null);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(true);
  const [error, setError] = useState("");
  const liveRef = useRef<EventSource | null>(null);

  // Keep filters in the URL so a view can be shared.
  useEffect(() => {
    const qs = params(filters, { range: filters.range });
    history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
  }, [filters]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [l, h, s] = await Promise.all([api.logs(filters, undefined, window ?? undefined), api.histogram(filters), api.services()]);
      setLogs(l);
      setMore(l.length === 100);
      setHist(h);
      setServices(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filters, window]);

  useEffect(() => { void load(); }, [load]);

  // Live tail: prepend new lines as they arrive.
  useEffect(() => {
    if (!live) return;
    const es = new EventSource(`/api/tail?${params(filters, { after: Math.max(0, ...logs.map((l) => l.id)) || undefined })}`);
    es.onmessage = (m) => {
      const rows = JSON.parse(m.data) as Log[];
      setLogs((prev) => [...rows, ...prev].sort((a, b) => b.ts - a.ts || b.id - a.id).slice(0, 1000));
    };
    es.onerror = () => setError("Live tail disconnected. Retrying…");
    es.onopen = () => setError("");
    liveRef.current = es;
    return () => es.close();
  }, [live, filters]);

  async function loadMore() {
    const older = await api.logs(filters, logs[logs.length - 1], window ?? undefined);
    setLogs((prev) => [...prev, ...older]);
    setMore(older.length === 100);
  }

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="app">
      <header>
        <a href="/" className="brand">logs.kamiltrela.com</a>
        <span className="muted">Live logs from every container on this server, with client IPs masked.</span>
        <a href="https://kamiltrela.com/projects/logs" className="muted right">How this works →</a>
      </header>

      <section className="controls">
        <form onSubmit={(e) => { e.preventDefault(); setWindow(null); setFilters({ ...filters, q: query }); }}>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search messages, e.g. 502 or database locked" aria-label="Search" />
        </form>
        <div className="chips" aria-label="Time range">
          {RANGES.map((r) => (
            <button type="button" key={r.label} className={filters.range === r.ms && !window ? "on" : ""}
              onClick={() => { setWindow(null); setFilters({ ...filters, range: r.ms }); }}>{r.label}</button>
          ))}
        </div>
        <div className="chips" aria-label="Levels">
          {LEVELS.map((l) => (
            <button type="button" key={l} className={`${filters.levels.includes(l) ? "on" : ""} lvl-${l}`}
              onClick={() => setFilters({ ...filters, levels: toggle(filters.levels, l) })}>{l}</button>
          ))}
        </div>
        <label className="live">
          <input type="checkbox" checked={live} onChange={(e) => { setWindow(null); setLive(e.target.checked); }} /> Live tail
        </label>
      </section>

      <div className="layout">
        <aside>
          <h2>Services</h2>
          <ul>
            {services.map((s) => (
              <li key={s.service}>
                <button type="button" className={filters.services.includes(s.service) ? "on" : ""}
                  onClick={() => setFilters({ ...filters, services: toggle(filters.services, s.service) })}>
                  <span>{s.service}</span>
                  <span className="count">{s.errors ? <b className="err">{s.errors}</b> : null} {s.total.toLocaleString()}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">Counts are for the last 24 hours. Click to filter.</p>
        </aside>

        <main>
          {hist && <Histogram buckets={hist.buckets} size={hist.size} onSelect={(from, to) => { setLive(false); setWindow({ from, to }); }} />}
          {window && (
            <p className="small">
              Showing {new Date(window.from).toLocaleTimeString()}–{new Date(window.to).toLocaleTimeString()}{" "}
              <button type="button" className="link" onClick={() => setWindow(null)}>clear</button>
            </p>
          )}
          {error && <p className="err small">{error}</p>}
          {loading && logs.length === 0 ? <p className="muted">Loading…</p> : logs.length === 0 ? (
            <p className="muted">No logs match these filters.</p>
          ) : (
            <ol className="logs">
              {logs.map((l) => (
                <LogRow key={l.id} log={l} onService={(s) => setFilters({ ...filters, services: [s] })} />
              ))}
            </ol>
          )}
          {more && !live && logs.length > 0 && (
            <button type="button" className="more" onClick={loadMore}>Load older</button>
          )}
        </main>
      </div>
    </div>
  );
}
