import { beforeEach, describe, expect, it } from "vitest";
import { makeInserter, openDb, prune, type Db } from "../server/db";
import { ftsQuery, histogram, parseCursor, search, services, since } from "../server/queries";
import type { LogEvent } from "../server/types";

const base = Date.parse("2026-12-11T12:00:00Z");
const ev = (i: number, o: Partial<LogEvent> = {}): LogEvent => ({
  ts: base + i * 60_000, service: "helpdesk", level: "info", message: `request ${i} ok`, fields: null, ...o,
});

describe("queries", () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(":memory:");
    makeInserter(db)([
      ev(0), ev(1, { level: "error", message: "database is locked" }), ev(2, { service: "caddy", message: "GET /api/health → 200" }),
      ev(3, { level: "warn", message: "slow query 1200ms" }), ev(4, { service: "caddy", level: "error", message: "GET /x → 502" }),
    ]);
  });

  it("filters by service, level and time", () => {
    expect(search(db, { services: ["caddy"] }).map((l) => l.message)).toEqual(["GET /x → 502", "GET /api/health → 200"]);
    expect(search(db, { levels: ["error"] })).toHaveLength(2);
    expect(search(db, { from: base + 2 * 60_000, to: base + 3 * 60_000 })).toHaveLength(2);
  });

  it("full-text searches with prefixes and survives FTS syntax in input", () => {
    expect(search(db, { q: "datab lock" }).map((l) => l.message)).toEqual(["database is locked"]);
    expect(search(db, { q: '"unbalanced AND (' })).toEqual([]);
    expect(ftsQuery("  ")).toBeNull();
  });

  it("pages newest first by event time with a (ts, id) cursor", () => {
    // An older event collected later (higher id) must still sort by its timestamp.
    makeInserter(db)([ev(-5, { message: "late arrival" }), ev(4, { message: "same minute as id 5" })]);
    const page1 = search(db, { limit: 3 });
    const last = page1[page1.length - 1];
    const page2 = search(db, { limit: 10, before: { ts: last.ts, id: last.id } });
    const all = [...page1, ...page2];
    expect(all.map((l) => l.id)).toEqual([7, 5, 4, 3, 2, 1, 6]);
    expect(all.map((l) => l.ts)).toEqual([...all.map((l) => l.ts)].sort((a, b) => b - a));
  });

  it("parses cursors strictly", () => {
    expect(parseCursor("123:45")).toEqual({ ts: 123, id: 45 });
    expect(parseCursor("123")).toBeUndefined();
    expect(parseCursor("1:2; DROP TABLE logs")).toBeUndefined();
  });

  it("returns lines after an id for live tail", () => {
    expect(since(db, { levels: ["error"] }, 2).map((l) => l.id)).toEqual([5]);
  });

  it("buckets counts by level, including empty buckets", () => {
    const h = histogram(db, { from: base, to: base + 10 * 60_000, buckets: 10 });
    expect(h.buckets).toHaveLength(10);
    expect(h.buckets[1].error).toBe(1);
    expect(h.buckets[3].warn).toBe(1);
    expect(h.buckets[9]).toMatchObject({ info: 0, error: 0 });
    expect(h.buckets.reduce((n, b) => n + b.info + b.warn + b.error + b.debug, 0)).toBe(5);
  });

  it("summarises services", () => {
    expect(services(db, 0)).toEqual([
      expect.objectContaining({ service: "caddy", total: 2, errors: 1 }),
      expect.objectContaining({ service: "helpdesk", total: 3, errors: 1 }),
    ]);
  });

  it("prunes by age and by row cap, keeping the index in sync", () => {
    expect(prune(db, 100_000, 3)).toBe(2);
    expect(search(db, {})).toHaveLength(3);
    expect(search(db, { q: "database" })).toEqual([]); // deleted row gone from FTS too
  });
});
