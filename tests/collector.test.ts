import { appendFileSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { collectOnce } from "../server/collector";
import { openDb, type Db } from "../server/db";
import { search } from "../server/queries";

const line = (msg: string, stream = "stdout") =>
  JSON.stringify({ log: msg + "\n", stream, time: new Date().toISOString() }) + "\n";

function container(root: string, id: string, name: string) {
  const dir = path.join(root, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "config.v2.json"), JSON.stringify({ Name: `/${name}` }));
  return path.join(dir, `${id}-json.log`);
}

describe("collector", () => {
  let root: string;
  let db: Db;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "docker-"));
    db = openDb(":memory:");
  });

  it("reads new lines once, tagging them with the container name", () => {
    const file = container(root, "abc", "helpdesk");
    writeFileSync(file, line("one") + line("two"));
    expect(collectOnce(db, { dir: root })).toBe(2);
    expect(collectOnce(db, { dir: root })).toBe(0); // nothing new
    appendFileSync(file, line("three"));
    expect(collectOnce(db, { dir: root })).toBe(1);
    expect(search(db, {}).map((l) => [l.service, l.message])).toEqual([
      ["helpdesk", "three"], ["helpdesk", "two"], ["helpdesk", "one"],
    ]);
  });

  it("waits for a partial line to be finished", () => {
    const file = container(root, "abc", "app");
    const full = line("complete");
    writeFileSync(file, full + full.slice(0, 10));
    expect(collectOnce(db, { dir: root })).toBe(1);
    appendFileSync(file, full.slice(10));
    expect(collectOnce(db, { dir: root })).toBe(1);
    expect(search(db, {}).map((l) => l.message)).toEqual(["complete", "complete"]);
  });

  it("starts from the beginning after log rotation", () => {
    const file = container(root, "abc", "app");
    writeFileSync(file, line("old 1") + line("old 2"));
    collectOnce(db, { dir: root });
    renameSync(file, file + ".1"); // docker rotates: new file, new inode
    writeFileSync(file, line("new"));
    expect(collectOnce(db, { dir: root })).toBe(1);
    expect(search(db, { limit: 1 })[0].message).toBe("new");
  });

  it("skips excluded containers", () => {
    writeFileSync(container(root, "a", "logs"), line("me"));
    writeFileSync(container(root, "b", "caddy"), line("them"));
    collectOnce(db, { dir: root, exclude: ["logs"] });
    expect(search(db, {}).map((l) => l.service)).toEqual(["caddy"]);
  });

  it("survives a missing directory", () => {
    const errors: Error[] = [];
    expect(collectOnce(db, { dir: path.join(root, "nope"), onError: (e) => errors.push(e) })).toBe(0);
    expect(errors).toHaveLength(1);
  });
});
