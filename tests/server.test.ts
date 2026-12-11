import { describe, expect, it } from "vitest";
import { makeInserter, openDb } from "../server/db";
import { buildServer } from "../server/server";

describe("API", () => {
  const db = openDb(":memory:");
  makeInserter(db)([{ ts: Date.now(), service: "caddy", level: "error", message: "GET / → 502", fields: null }]);
  const app = buildServer(db);

  it("serves health, logs and services", async () => {
    expect((await app.inject("/api/health")).json()).toEqual({ status: "ok" });
    const logs = (await app.inject("/api/logs?levels=error&services=caddy")).json();
    expect(logs).toHaveLength(1);
    expect((await app.inject("/api/services")).json()[0]).toMatchObject({ service: "caddy", errors: 1 });
  });

  it("validates histogram ranges", async () => {
    expect((await app.inject("/api/histogram?from=2000&to=1000")).statusCode).toBe(400);
    const h = (await app.inject("/api/histogram")).json();
    expect(h.buckets.length).toBeGreaterThan(0);
  });

  it("404s unknown API routes", async () => {
    expect((await app.inject("/api/nope")).statusCode).toBe(404);
  });
});
