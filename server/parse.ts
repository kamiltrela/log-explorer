import type { Level, LogEvent } from "./types";
import { maskIps, redact } from "./redact";

/** One line of Docker's json-file log driver. */
export type DockerLine = { log: string; stream: "stdout" | "stderr"; time: string };

export function parseDockerLine(line: string): DockerLine | null {
  try {
    const v = JSON.parse(line);
    return typeof v?.log === "string" && typeof v?.time === "string" ? v : null;
  } catch {
    return null;
  }
}

export function normalizeLevel(raw: unknown): Level | null {
  if (typeof raw === "number") {
    // pino-style numeric levels
    return raw >= 50 ? "error" : raw >= 40 ? "warn" : raw >= 30 ? "info" : "debug";
  }
  if (typeof raw !== "string") return null;
  switch (raw.toLowerCase()) {
    case "trace": case "debug": case "verbose": return "debug";
    case "info": case "information": case "notice": return "info";
    case "warn": case "warning": return "warn";
    case "error": case "err": case "fatal": case "critical": case "crit": case "panic": return "error";
    default: return null;
  }
}

function guessLevel(text: string, stream: string): Level {
  if (/\b(error|exception|fatal|panic|failed)\b/i.test(text)) return "error";
  if (/\b(warn|warning|deprecated)\b/i.test(text)) return "warn";
  return stream === "stderr" ? "warn" : "info";
}

type Json = Record<string, any>;

/** Caddy access logs: turn the structured request into a one-line summary. */
function fromCaddy(j: Json): Pick<LogEvent, "level" | "message"> | null {
  if (j.logger !== "http.log.access" && j.msg !== "handled request") return null;
  const r = j.request ?? {};
  const status = Number(j.status ?? 0);
  const ms = typeof j.duration === "number" ? Math.round(j.duration * 1000) : null;
  return {
    level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
    message: `${r.method ?? "?"} ${r.host ?? ""}${r.uri ?? ""} → ${status}${ms !== null ? ` (${ms}ms)` : ""}`,
  };
}

/** Turn the text a container wrote into a structured, redacted event. */
export function parseMessage(text: string, service: string, dockerTime: string, stream = "stdout"): LogEvent | null {
  const trimmed = text.replace(/\s+$/, "");
  if (!trimmed) return null;
  let ts = Date.parse(dockerTime);
  if (Number.isNaN(ts)) ts = Date.now();

  if (trimmed.startsWith("{")) {
    let j: Json | null = null;
    try {
      j = JSON.parse(trimmed);
    } catch {
      /* not JSON after all */
    }
    if (j && typeof j === "object") {
      const caddy = fromCaddy(j);
      const level =
        caddy?.level ?? normalizeLevel(j.level ?? j.LogLevel ?? j.severity ?? j.lvl) ?? guessLevel(trimmed, stream);
      const message =
        caddy?.message ??
        String(j.msg ?? j.message ?? j.Message ?? j.error ?? trimmed);
      const exception = typeof j.Exception === "string" ? `\n${j.Exception.split("\n")[0]}` : "";
      return { ts, service, level, message: maskIps(message + exception), fields: redact(j) };
    }
  }

  return { ts, service, level: guessLevel(trimmed, stream), message: maskIps(trimmed), fields: null };
}
