import { describe, expect, it } from "vitest";
import { normalizeLevel, parseDockerLine, parseMessage } from "../server/parse";
import { maskIps, redact } from "../server/redact";

const T = "2026-12-11T19:30:31.123456789Z";

describe("parseMessage", () => {
  it("reads the uptime worker's JSON logs", () => {
    const e = parseMessage('{"ts":"x","level":"warn","service":"uptime-worker","msg":"incident opened","monitor":"helpdesk"}\n', "status-worker", T)!;
    expect(e).toMatchObject({ service: "status-worker", level: "warn", message: "incident opened" });
    expect(e.fields).toMatchObject({ monitor: "helpdesk" });
    expect(e.ts).toBe(Date.parse(T));
  });

  it("reads .NET JSON console logs, including the first line of an exception", () => {
    const line = JSON.stringify({ LogLevel: "Error", Category: "Db", Message: "Query failed", Exception: "SqliteException: locked\n   at Foo()" });
    const e = parseMessage(line, "helpdesk", T)!;
    expect(e.level).toBe("error");
    expect(e.message).toBe("Query failed\nSqliteException: locked");
  });

  it("summarises Caddy access logs and drops headers", () => {
    const line = JSON.stringify({
      level: "info", logger: "http.log.access", msg: "handled request", status: 502, duration: 0.0123,
      request: { method: "GET", host: "status.kamiltrela.com", uri: "/api/health", remote_ip: "203.0.113.77", headers: { Cookie: ["secret"] } },
    });
    const e = parseMessage(line, "caddy", T)!;
    expect(e.level).toBe("error");
    expect(e.message).toBe("GET status.kamiltrela.com/api/health → 502 (12ms)");
    expect(JSON.stringify(e.fields)).not.toContain("secret");
    expect(JSON.stringify(e.fields)).toContain("203.0.113.0");
  });

  it("guesses a level for plain text", () => {
    expect(parseMessage("Error: connect ECONNREFUSED", "x", T)!.level).toBe("error");
    expect(parseMessage("ready on port 3000", "x", T)!.level).toBe("info");
    expect(parseMessage("something odd", "x", T, "stderr")!.level).toBe("warn");
  });

  it("ignores blank lines", () => {
    expect(parseMessage("   \n", "x", T)).toBeNull();
  });
});

describe("normalizeLevel", () => {
  it("maps common spellings", () => {
    expect(normalizeLevel("Information")).toBe("info");
    expect(normalizeLevel("WARNING")).toBe("warn");
    expect(normalizeLevel("Critical")).toBe("error");
    expect(normalizeLevel(50)).toBe("error");
    expect(normalizeLevel("banana")).toBeNull();
  });
});

describe("parseDockerLine", () => {
  it("parses json-file lines and rejects junk", () => {
    expect(parseDockerLine('{"log":"hi\\n","stream":"stdout","time":"' + T + '"}')).toMatchObject({ log: "hi\n" });
    expect(parseDockerLine("not json")).toBeNull();
  });
});

describe("redaction", () => {
  it("masks IPv4 and IPv6 but leaves times alone", () => {
    expect(maskIps("from 192.168.1.42 at 19:30:31")).toBe("from 192.168.1.0 at 19:30:31");
    expect(maskIps("client 2001:db8:85a3:0:0:8a2e:370:7334")).toBe("client 2001:db8:85a3::");
    expect(maskIps("client 2001:db8::1")).toBe("client 2001:db8:1::");
  });

  it("drops sensitive keys at any depth", () => {
    expect(redact({ a: { Authorization: "x", password: "y", ok: 1 } })).toEqual({ a: { ok: 1 } });
  });
});
