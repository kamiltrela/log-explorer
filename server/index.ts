import { mkdirSync } from "node:fs";
import path from "node:path";
import { collectOnce } from "./collector";
import { openDb, prune } from "./db";
import { buildServer } from "./server";

const DATA_DIR = process.env.DATA_DIR ?? "data";
const LOGS_DIR = process.env.DOCKER_LOGS_DIR ?? "/var/lib/docker/containers";
const PORT = Number(process.env.PORT ?? 3000);
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS ?? 7);
const MAX_ROWS = Number(process.env.MAX_ROWS ?? 1_000_000);
const EXCLUDE = (process.env.EXCLUDE_CONTAINERS ?? "logs").split(",").filter(Boolean);

// This app's own logs, in the same JSON shape it parses from everyone else.
const log = (level: string, msg: string, fields: object = {}) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, service: "log-explorer", msg, ...fields }));

mkdirSync(DATA_DIR, { recursive: true });
const db = openDb(path.join(DATA_DIR, "logs.db"));

let collecting = false;
const collect = () => {
  if (collecting) return;
  collecting = true;
  try {
    collectOnce(db, { dir: LOGS_DIR, exclude: EXCLUDE, onError: (e) => log("error", "collector failed", { error: e.message }) });
  } finally {
    collecting = false;
  }
};
const collectTimer = setInterval(collect, 2000);
collect();

const pruneTimer = setInterval(() => {
  const removed = prune(db, RETENTION_DAYS, MAX_ROWS);
  if (removed) log("info", "pruned old logs", { removed });
}, 3600_000);

const app = buildServer(db, { webDir: process.env.WEB_DIR ?? "dist/web" });
await app.listen({ port: PORT, host: "0.0.0.0" });
log("info", "log explorer started", { port: PORT, logsDir: LOGS_DIR });

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, async () => {
    clearInterval(collectTimer);
    clearInterval(pruneTimer);
    await app.close();
    db.close();
    process.exit(0);
  });
}
