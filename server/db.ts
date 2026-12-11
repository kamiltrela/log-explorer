import Database from "better-sqlite3";
import type { LogEvent } from "./types";

export type Db = Database.Database;

export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS logs (
      id      INTEGER PRIMARY KEY,
      ts      INTEGER NOT NULL,
      service TEXT    NOT NULL,
      level   TEXT    NOT NULL,
      message TEXT    NOT NULL,
      fields  TEXT
    );
    CREATE INDEX IF NOT EXISTS logs_ts ON logs (ts);
    CREATE INDEX IF NOT EXISTS logs_service_ts ON logs (service, ts);
    CREATE INDEX IF NOT EXISTS logs_level_ts ON logs (level, ts);

    -- Full-text index over the message, kept in sync by triggers.
    CREATE VIRTUAL TABLE IF NOT EXISTS logs_fts USING fts5(message, content='logs', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS logs_ai AFTER INSERT ON logs BEGIN
      INSERT INTO logs_fts(rowid, message) VALUES (new.id, new.message);
    END;
    CREATE TRIGGER IF NOT EXISTS logs_ad AFTER DELETE ON logs BEGIN
      INSERT INTO logs_fts(logs_fts, rowid, message) VALUES ('delete', old.id, old.message);
    END;

    -- Where the collector got to in each container's log file.
    CREATE TABLE IF NOT EXISTS offsets (
      container_id TEXT PRIMARY KEY,
      inode        INTEGER NOT NULL,
      pos          INTEGER NOT NULL
    );
  `);
  return db;
}

export function makeInserter(db: Db) {
  const insert = db.prepare(
    "INSERT INTO logs (ts, service, level, message, fields) VALUES (@ts, @service, @level, @message, @fields)",
  );
  const saveOffset = db.prepare(
    "INSERT INTO offsets (container_id, inode, pos) VALUES (?, ?, ?) ON CONFLICT(container_id) DO UPDATE SET inode = excluded.inode, pos = excluded.pos",
  );
  // Events and the new file offset are committed together, so a crash never duplicates or drops lines.
  return db.transaction((events: LogEvent[], offset?: { containerId: string; inode: number; pos: number }) => {
    for (const e of events) insert.run({ ...e, fields: e.fields ? JSON.stringify(e.fields) : null });
    if (offset) saveOffset.run(offset.containerId, offset.inode, offset.pos);
  });
}

export function getOffset(db: Db, containerId: string): { inode: number; pos: number } | undefined {
  return db.prepare("SELECT inode, pos FROM offsets WHERE container_id = ?").get(containerId) as
    | { inode: number; pos: number }
    | undefined;
}

/** Keep the database inside its memory and disk budget. */
export function prune(db: Db, retentionDays: number, maxRows: number): number {
  const cutoff = Date.now() - retentionDays * 86_400_000;
  let removed = db.prepare("DELETE FROM logs WHERE ts < ?").run(cutoff).changes;
  const { n } = db.prepare("SELECT count(*) AS n FROM logs").get() as { n: number };
  if (n > maxRows) {
    removed += db
      .prepare("DELETE FROM logs WHERE id IN (SELECT id FROM logs ORDER BY id LIMIT ?)")
      .run(n - maxRows).changes;
  }
  return removed;
}
