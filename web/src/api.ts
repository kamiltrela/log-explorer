export type Level = "debug" | "info" | "warn" | "error";
export const LEVELS: Level[] = ["error", "warn", "info", "debug"];
export type Log = { id: number; ts: number; service: string; level: Level; message: string; fields: Record<string, unknown> | null };
export type Bucket = { t: number } & Record<Level, number>;
export type Service = { service: string; total: number; errors: number; lastSeen: number };

export type Filters = { services: string[]; levels: Level[]; q: string; range: number /* ms back from now */ };

export function params(f: Filters, extra: Record<string, string | number | undefined> = {}) {
  const p = new URLSearchParams();
  if (f.services.length) p.set("services", f.services.join(","));
  if (f.levels.length) p.set("levels", f.levels.join(","));
  if (f.q.trim()) p.set("q", f.q.trim());
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) p.set(k, String(v));
  return p.toString();
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

export const api = {
  logs: (f: Filters, before?: Log, window?: { from: number; to: number }) =>
    get<Log[]>(`/api/logs?${params(f, { from: window?.from ?? Date.now() - f.range, to: window?.to, before: before ? `${before.ts}:${before.id}` : undefined, limit: 100 })}`),
  histogram: (f: Filters) => {
    const to = Date.now();
    return get<{ size: number; buckets: Bucket[] }>(`/api/histogram?${params(f, { from: to - f.range, to, buckets: 60 })}`);
  },
  services: () => get<Service[]>("/api/services"),
};
