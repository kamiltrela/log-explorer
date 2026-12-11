import type { Db } from "./db";
import { LEVELS, type Level, type StoredLog } from "./types";

export type Filters = {
  services?: string[];
  levels?: Level[];
  q?: string;
  from?: number;
  to?: number;
};

/** Turn free text into a safe FTS5 query: every word must appear, as a prefix match. */
export function ftsQuery(q: string): string | null {
  const words = q.match(/[\p{L}\p{N}_.\-/]+/gu) ?? [];
  const terms = words.map((w) => `"${w.replace(/"/g, "")}"*`);
  return terms.length ? terms.join(" AND ") : null;
}

function where(f: Filters) {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (f.services?.length) {
    clauses.push(`service IN (${f.services.map(() => "?").join(",")})`);
    params.push(...f.services);
  }
  const levels = f.levels?.filter((l) => LEVELS.includes(l));
  if (levels?.length) {
    clauses.push(`level IN (${levels.map(() => "?").join(",")})`);
    params.push(...levels);
  }
  if (f.from) { clauses.push("ts >= ?"); params.push(f.from); }
  if (f.to) { clauses.push("ts <= ?"); params.push(f.to); }
  const fts = f.q ? ftsQuery(f.q) : null;
  if (fts) {
    clauses.push("id IN (SELECT rowid FROM logs_fts WHERE logs_fts MATCH ?)");
    params.push(fts);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

type Row = { id: number; ts: number; service: string; level: Level; message: string; fields: string | null };
const toLog = (r: Row): StoredLog => ({ ...r, fields: r.fields ? JSON.parse(r.fields) : null });

export type Cursor = { ts: number; id: number };

/** "ts:id" of the last row on a page, used to fetch the next (older) page. */
export function parseCursor(v?: string): Cursor | undefined {
  const m = v?.match(/^(\d+):(\d+)$/);
  return m ? { ts: Number(m[1]), id: Number(m[2]) } : undefined;
}

/**
 * Newest first by event time. Containers are collected in turn, so ids are not in time
 * order across services; paging uses a (ts, id) keyset cursor instead of an offset.
 */
export function search(db: Db, f: Filters & { before?: Cursor; limit?: number }): StoredLog[] {
  const w = where(f);
  const extra = f.before ? `${w.sql ? " AND" : "WHERE"} (ts < ? OR (ts = ? AND id < ?))` : "";
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const rows = db
    .prepare(`SELECT * FROM logs ${w.sql}${extra} ORDER BY ts DESC, id DESC LIMIT ?`)
    .all(...w.params, ...(f.before ? [f.before.ts, f.before.ts, f.before.id] : []), limit) as Row[];
  return rows.map(toLog);
}

/** Everything newer than an id, oldest first: used by live tail. */
export function since(db: Db, f: Filters, afterId: number, limit = 200): StoredLog[] {
  const w = where(f);
  const rows = db
    .prepare(`SELECT * FROM logs ${w.sql}${w.sql ? " AND" : "WHERE"} id > ? ORDER BY id LIMIT ?`)
    .all(...w.params, afterId, limit) as Row[];
  return rows.map(toLog);
}

export function latestId(db: Db): number {
  return (db.prepare("SELECT coalesce(max(id), 0) AS id FROM logs").get() as { id: number }).id;
}

export type Bucket = { t: number } & Record<Level, number>;

/** Counts per level in fixed time buckets, for the histogram. Empty buckets are included. */
export function histogram(db: Db, f: Filters & { from: number; to: number; buckets?: number }): { size: number; buckets: Bucket[] } {
  const n = Math.min(Math.max(f.buckets ?? 60, 10), 240);
  const size = Math.max(Math.ceil((f.to - f.from) / n), 1000);
  const w = where(f);
  const rows = db
    .prepare(`SELECT (ts - ?) / ? AS b, level, count(*) AS c FROM logs ${w.sql} GROUP BY b, level`)
    .all(f.from, size, ...w.params) as { b: number; level: Level; c: number }[];
  const buckets: Bucket[] = Array.from({ length: n }, (_, i) => ({ t: f.from + i * size, debug: 0, info: 0, warn: 0, error: 0 }));
  for (const r of rows) {
    const i = Math.floor(r.b);
    if (i >= 0 && i < n) buckets[i][r.level] += r.c;
  }
  return { size, buckets };
}

export function services(db: Db, sinceMs: number) {
  return db
    .prepare(
      `SELECT service, count(*) AS total, sum(level = 'error') AS errors, max(ts) AS lastSeen
       FROM logs WHERE ts >= ? GROUP BY service ORDER BY service`,
    )
    .all(sinceMs) as { service: string; total: number; errors: number; lastSeen: number }[];
}
