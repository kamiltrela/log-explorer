# Log explorer

[![Deploy](https://github.com/kamiltrela/log-explorer/actions/workflows/deploy.yml/badge.svg)](https://github.com/kamiltrela/log-explorer/actions/workflows/deploy.yml)

Live at **[logs.kamiltrela.com](https://logs.kamiltrela.com)**.

Searchable, live logs from every container on the kamiltrela.com server: the Caddy reverse proxy, the portfolio, the status page and its worker, and the helpdesk. Built so that when something breaks, the first question ("what do the logs say?") takes one search to answer.

![log explorer](docs/logs.png)

## Features

- **Collects from every container automatically.** No agents and no app changes: it tails Docker's `json-file` logs and tags each line with its container name.
- **Understands the formats on this server:** Caddy access logs (summarised as `GET host/path → 502 (12ms)`), .NET JSON console logs (with the first line of any exception), the uptime worker's JSON, and plain text with a level guessed from its content.
- **Full-text search** (SQLite FTS5, prefix matching), plus filters by service, level and time range. Filters live in the URL, so a view can be shared.
- **Error-rate histogram:** stacked by level. Click a bar to zoom into that slice of time.
- **Live tail** over Server-Sent Events.
- **Privacy by default:** client IPs are truncated (`203.0.113.0`), and request/response headers, cookies and tokens are dropped *before* anything is stored.
- **Bounded:** 7-day retention and a row cap keep it inside a 256 MB memory limit.

## How it works

```
/var/lib/docker/containers/<id>/<id>-json.log  (read-only mount)
        │ every 2s: read new complete lines since saved offset
        ▼
   parse → redact → SQLite (WAL) ──► FTS5 index (triggers)
                          │
     Fastify API: /api/logs  /api/histogram  /api/services  /api/tail (SSE)
                          │
                   React + Vite UI
```

- **No lost or duplicated lines.** Each file's read offset is saved in the same transaction as the lines it produced. The collector only advances past complete lines, and on rotation (new inode or a truncated file) it starts the new file from the beginning.
- **Correct ordering across services.** Containers are read in turn, so row ids aren't in time order. Results are sorted by event time and paged with a `(ts, id)` keyset cursor, not an offset.
- **Safe search input.** Free text is tokenised and quoted before it reaches FTS5, so `"unbalanced AND (` is just a search, not a syntax error.
- **Locked-down container.** It needs root to read Docker's root-only log files, so it runs with no Linux capabilities, a read-only filesystem and `no-new-privileges`, and it never mounts the Docker socket.

## Stack

TypeScript · Node.js 22 · Fastify · better-sqlite3 (WAL + FTS5) · React 19 · Vite · Vitest · Docker

## Run locally

```bash
npm install
npx tsx scripts/fake-docker-logs.ts /tmp/fake-docker 6   # 6 hours of realistic fake container logs
DOCKER_LOGS_DIR=/tmp/fake-docker npm run dev              # API on :3000
npm run dev:web                                           # UI on :5173
npm test
```

## Deploy

Pushing to `main` runs typecheck, tests and build, then builds an image, pushes it to GHCR and deploys it to `/opt/apps/log-explorer` (once `DEPLOY_ENABLED` is `true`). Caddy serves it at `logs.kamiltrela.com`. See [vps-infrastructure](https://github.com/kamiltrela/vps-infrastructure).

## Part of kamiltrela.com

Every project runs on one self-managed VPS. The others:

- **Portfolio**: [kamiltrela.com](https://kamiltrela.com) · [source](https://github.com/kamiltrela/portfolio)
- **Uptime monitor**: [status.kamiltrela.com](https://status.kamiltrela.com) · [source](https://github.com/kamiltrela/uptime-monitor)
- **Helpdesk**: [helpdesk.kamiltrela.com](https://helpdesk.kamiltrela.com) · [source](https://github.com/kamiltrela/helpdesk)
- **Infrastructure and Grafana**: [grafana.kamiltrela.com](https://grafana.kamiltrela.com) · [source](https://github.com/kamiltrela/vps-infrastructure)
