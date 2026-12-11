import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import type { Db } from "./db";
import { histogram, latestId, parseCursor, search, services, since, type Filters } from "./queries";
import type { Level } from "./types";

type Query = Record<string, string | undefined>;

function filters(q: Query): Filters {
  const list = (v?: string) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined);
  const num = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
  return {
    services: list(q.services),
    levels: list(q.levels) as Level[] | undefined,
    q: q.q?.slice(0, 200),
    from: num(q.from),
    to: num(q.to),
  };
}

export function buildServer(db: Db, opts: { webDir?: string; maxTailClients?: number } = {}) {
  const app = Fastify({ logger: false });
  let tailClients = 0;

  app.get("/api/health", async () => {
    db.prepare("SELECT 1").get();
    return { status: "ok" };
  });

  app.get("/api/services", async (req) => {
    const q = req.query as Query;
    const sinceMs = Number(q.since) || Date.now() - 24 * 3600_000;
    return services(db, sinceMs);
  });

  app.get("/api/logs", async (req) => {
    const q = req.query as Query;
    return search(db, { ...filters(q), before: parseCursor(q.before), limit: Number(q.limit) || undefined });
  });

  app.get("/api/histogram", async (req, reply) => {
    const q = req.query as Query;
    const f = filters(q);
    const to = f.to ?? Date.now();
    const from = f.from ?? to - 3600_000;
    if (from >= to) return reply.code(400).send({ error: "from must be before to" });
    return histogram(db, { ...f, from, to, buckets: Number(q.buckets) || undefined });
  });

  // Live tail over Server-Sent Events: pushes new matching lines once a second.
  app.get("/api/tail", (req, reply) => {
    if (tailClients >= (opts.maxTailClients ?? 50)) return reply.code(503).send({ error: "too many live viewers" });
    tailClients++;
    const f = filters(req.query as Query);
    let last = Number((req.query as Query).after) || latestId(db);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(": connected\n\n");

    const timer = setInterval(() => {
      const rows = since(db, f, last);
      if (rows.length) {
        last = rows[rows.length - 1].id;
        res.write(`data: ${JSON.stringify(rows)}\n\n`);
      } else {
        res.write(": ping\n\n");
      }
    }, 1000);

    req.raw.on("close", () => {
      clearInterval(timer);
      tailClients--;
    });
  });

  if (opts.webDir) {
    app.register(fastifyStatic, { root: path.resolve(opts.webDir) });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith("/api/") ? reply.code(404).send({ error: "not found" }) : reply.sendFile("index.html"),
    );
  }
  return app;
}
