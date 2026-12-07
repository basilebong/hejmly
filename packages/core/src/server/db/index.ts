import { Database } from "bun:sqlite";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";

export type Db = BunSQLiteDatabase & { $client: Database };

const BUSY_TIMEOUT_MS = 5000;

const applyPragmas = (sqlite: Database): void => {
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA synchronous = NORMAL");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  sqlite.exec("PRAGMA secure_delete = ON");
};

export const createDb = (opts: { path: string }): Db => {
  const sqlite = new Database(opts.path);
  applyPragmas(sqlite);
  return drizzle({ client: sqlite });
};

export type WalCheckpoint = { busy: boolean; log: number; checkpointed: number };

const isCheckpointRow = (
  row: unknown,
): row is { busy: number; log: number; checkpointed: number } =>
  typeof row === "object" &&
  row !== null &&
  "busy" in row &&
  typeof row.busy === "number" &&
  "log" in row &&
  typeof row.log === "number" &&
  "checkpointed" in row &&
  typeof row.checkpointed === "number";

export const checkpointWal = (db: Db): WalCheckpoint => {
  const sqlite = db.$client;
  sqlite.exec("PRAGMA busy_timeout = 0");
  try {
    const row: unknown = sqlite.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (!isCheckpointRow(row)) throw new Error("wal_checkpoint returned no status row");
    return { busy: row.busy !== 0, log: row.log, checkpointed: row.checkpointed };
  } finally {
    sqlite.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  }
};
