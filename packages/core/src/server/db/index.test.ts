import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { checkpointWal, createDb } from "./index.ts";

describe("createDb", () => {
  test("opens an in-memory sqlite and accepts DDL", () => {
    const db = createDb({ path: ":memory:" });
    expect(() => {
      db.run(sql`CREATE TABLE t (id INTEGER PRIMARY KEY)`);
      db.run(sql`INSERT INTO t (id) VALUES (1)`);
    }).not.toThrow();
  });

  test("enforces foreign_keys PRAGMA", () => {
    const db = createDb({ path: ":memory:" });
    db.run(sql`CREATE TABLE parent (id INTEGER PRIMARY KEY)`);
    db.run(
      sql`CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id))`,
    );
    expect(() => db.run(sql`INSERT INTO child (id, parent_id) VALUES (1, 999)`)).toThrow();
  });

  test("two in-memory dbs are isolated", () => {
    const a = createDb({ path: ":memory:" });
    const b = createDb({ path: ":memory:" });
    a.run(sql`CREATE TABLE t (id INTEGER PRIMARY KEY)`);
    a.run(sql`INSERT INTO t (id) VALUES (1)`);
    expect(() => b.run(sql`SELECT id FROM t`)).toThrow();
  });
});

describe("deleted data leaves the disk", () => {
  test("secure_delete is on, so freed pages are overwritten", () => {
    const db = createDb({ path: ":memory:" });
    expect(db.$client.query("PRAGMA secure_delete").get()).toEqual({ secure_delete: 1 });
  });

  test("checkpointWal folds the WAL into the database and truncates it", () => {
    const dir = mkdtempSync(join(tmpdir(), "hejmly-wal-"));
    try {
      const path = join(dir, "app.db");
      const db = createDb({ path });
      db.run(sql`CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT NOT NULL)`);
      db.run(sql`INSERT INTO t (body) VALUES (${"secret".repeat(1000)})`);
      expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
      checkpointWal(db);
      expect(statSync(`${path}-wal`).size).toBe(0);
      expect(db.$client.query("SELECT COUNT(*) AS n FROM t").get()).toEqual({ n: 1 });
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
