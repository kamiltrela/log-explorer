import { closeSync, openSync, readSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Db } from "./db";
import { getOffset, makeInserter } from "./db";
import { parseDockerLine, parseMessage } from "./parse";
import type { LogEvent } from "./types";

const CHUNK = 1024 * 1024; // read at most 1 MB per file per tick

export type CollectorOptions = {
  dir: string; // e.g. /var/lib/docker/containers (mounted read-only)
  exclude?: string[]; // container names to skip, e.g. this app itself
  onError?: (err: Error) => void;
};

/** Container name from Docker's config.v2.json, without the leading slash. */
function containerName(dir: string): string | null {
  try {
    const cfg = JSON.parse(readFileSync(path.join(dir, "config.v2.json"), "utf8"));
    return typeof cfg.Name === "string" ? cfg.Name.replace(/^\//, "") : null;
  } catch {
    return null;
  }
}

/**
 * Reads new lines from every container's json-file log since the last saved offset.
 * Handles rotation (new inode or truncated file) by starting the new file from 0,
 * and never stores a half-written line: the offset only advances past complete lines.
 */
export function collectOnce(db: Db, opts: CollectorOptions): number {
  const insert = makeInserter(db);
  let total = 0;
  let ids: string[];
  try {
    ids = readdirSync(opts.dir);
  } catch (err) {
    opts.onError?.(err as Error);
    return 0;
  }

  for (const id of ids) {
    const dir = path.join(opts.dir, id);
    const file = path.join(dir, `${id}-json.log`);
    const name = containerName(dir);
    if (!name || opts.exclude?.includes(name)) continue;

    let st;
    try {
      st = statSync(file);
    } catch {
      continue; // container without a log file (e.g. created, not started)
    }

    const saved = getOffset(db, id);
    let pos = saved && saved.inode === st.ino && saved.pos <= st.size ? saved.pos : 0;
    if (pos >= st.size) continue;

    const len = Math.min(CHUNK, st.size - pos);
    const buf = Buffer.alloc(len);
    const fd = openSync(file, "r");
    try {
      readSync(fd, buf, 0, len, pos);
    } finally {
      closeSync(fd);
    }

    const lastNewline = buf.lastIndexOf(0x0a);
    if (lastNewline === -1) continue; // only a partial line so far
    const text = buf.subarray(0, lastNewline).toString("utf8");
    pos += lastNewline + 1;

    const events: LogEvent[] = [];
    for (const line of text.split("\n")) {
      const d = parseDockerLine(line);
      if (!d) continue;
      const e = parseMessage(d.log, name, d.time, d.stream);
      if (e) events.push(e);
    }
    insert(events, { containerId: id, inode: st.ino, pos });
    total += events.length;
  }
  return total;
}
