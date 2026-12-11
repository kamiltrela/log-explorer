// Writes Docker-style json-file logs for a few fake containers so the explorer can be
// run and demoed locally without Docker. Usage: tsx scripts/fake-docker-logs.ts <dir> [hours]
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2] ?? "/tmp/fake-docker";
const hours = Number(process.argv[3] ?? 6);
const now = Date.now();
const rnd = (n: number) => Math.floor(Math.random() * n);

const containers: Record<string, (t: number) => [string, string] | null> = {
  caddy: (t) => {
    const routes = [["kamiltrela.com", "/"], ["kamiltrela.com", "/projects/helpdesk"], ["status.kamiltrela.com", "/"], ["helpdesk.kamiltrela.com", "/api/tickets"], ["helpdesk.kamiltrela.com", "/api/health"]];
    const [host, uri] = routes[rnd(routes.length)];
    // a short burst of 502s about 2 hours ago
    const outage = Math.abs(t - (now - 2 * 3600_000)) < 4 * 60_000 && host.startsWith("helpdesk");
    const status = outage ? 502 : Math.random() < 0.02 ? 404 : 200;
    return ["stdout", JSON.stringify({ level: "info", ts: t / 1000, logger: "http.log.access", msg: "handled request",
      request: { remote_ip: `203.0.113.${rnd(255)}`, method: "GET", host, uri, headers: { "User-Agent": ["Mozilla/5.0"] } },
      status, duration: (20 + rnd(80)) / 1000, size: 1000 + rnd(9000) })];
  },
  "status-worker": (t) => Math.random() < 0.3
    ? ["stdout", JSON.stringify({ ts: new Date(t).toISOString(), level: "info", service: "uptime-worker", msg: "check ok", monitor: ["portfolio", "helpdesk"][rnd(2)], latencyMs: 40 + rnd(60) })]
    : null,
  helpdesk: (t) => {
    if (Math.abs(t - (now - 2 * 3600_000)) < 4 * 60_000)
      return ["stdout", JSON.stringify({ Timestamp: new Date(t).toISOString(), LogLevel: "Error", Category: "Microsoft.EntityFrameworkCore.Database.Command", Message: "Failed executing DbCommand: database is locked", Exception: "Microsoft.Data.Sqlite.SqliteException (0x80004005): SQLite Error 5: 'database is locked'." })];
    if (Math.random() < 0.15)
      return ["stdout", JSON.stringify({ Timestamp: new Date(t).toISOString(), ...(Math.random() < 0.1
        ? { LogLevel: "Warning", Message: "Slow request: GET /api/tickets took 1240ms" }
        : { LogLevel: "Information", Message: "Request finished HTTP/1.1 GET /api/tickets - 200" }), Category: "Microsoft.AspNetCore.Hosting.Diagnostics" })];
    return null;
  },
  portfolio: (t) => (Math.random() < 0.02 ? ["stdout", `▲ Next.js 16.5.1 - Local: http://0.0.0.0:3000`] : null),
};

let id = 0;
for (const [name, gen] of Object.entries(containers)) {
  const cid = `fake${String(++id).padStart(60, "0")}`;
  const cdir = path.join(dir, cid);
  mkdirSync(cdir, { recursive: true });
  writeFileSync(path.join(cdir, "config.v2.json"), JSON.stringify({ Name: `/${name}` }));
  const lines: string[] = [];
  for (let t = now - hours * 3600_000; t < now; t += 20_000 + rnd(20_000)) {
    const out = gen(t);
    if (out) lines.push(JSON.stringify({ log: out[1] + "\n", stream: out[0], time: new Date(t).toISOString() }));
  }
  appendFileSync(path.join(cdir, `${cid}-json.log`), lines.join("\n") + "\n");
  console.log(`${name}: ${lines.length} lines`);
}
