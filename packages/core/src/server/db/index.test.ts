import { Database } from "bun:sqlite";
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
      expect(checkpointWal(db)).toEqual({ busy: false, log: 0, checkpointed: 0 });
      expect(statSync(`${path}-wal`).size).toBe(0);
      expect(db.$client.query("SELECT COUNT(*) AS n FROM t").get()).toEqual({ n: 1 });
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("checkpointWal reports a reader in the way at once instead of waiting for busy_timeout", () => {
    const dir = mkdtempSync(join(tmpdir(), "hejmly-wal-"));
    try {
      const path = join(dir, "app.db");
      const db = createDb({ path });
      db.run(sql`CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT NOT NULL)`);
      db.run(sql`INSERT INTO t (body) VALUES (${"secret".repeat(1000)})`);
      const reader = new Database(path);
      reader.exec("BEGIN");
      reader.query("SELECT COUNT(*) FROM t").get();
      db.run(sql`INSERT INTO t (body) VALUES (${"more".repeat(1000)})`);

      const started = performance.now();
      const blocked = checkpointWal(db);
      expect(performance.now() - started).toBeLessThan(1000);
      expect(blocked.busy).toBe(true);
      expect(db.$client.query("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });

      reader.exec("COMMIT");
      reader.close();
      expect(checkpointWal(db)).toEqual({ busy: false, log: 0, checkpointed: 0 });
      expect(statSync(`${path}-wal`).size).toBe(0);
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
