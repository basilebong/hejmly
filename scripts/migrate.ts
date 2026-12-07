#!/usr/bin/env bun
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { linkExistingClientsToResource } from "../packages/core/src/server/auth/backfill.ts";
import { createDb } from "../packages/core/src/server/db/index.ts";
import {
  describeForeignKeyViolations,
  foreignKeyViolations,
} from "../packages/core/src/server/db/integrity.ts";
import { parseEnv } from "../packages/core/src/shared/env.ts";

const env = parseEnv(process.env);
const dbPath = env.DATABASE_PATH ?? "./data/app.db";

if (dbPath !== ":memory:") {
  mkdirSync(dirname(resolve(dbPath)), { recursive: true });
}

const db = createDb({ path: dbPath });

const transfersTable = db.$client
  .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'expenses_transfers'")
  .get();
if (transfersTable !== null) {
  const row: unknown = db.$client.query("SELECT COUNT(*) AS n FROM expenses_transfers").get();
  if (typeof row !== "object" || row === null || !("n" in row) || typeof row.n !== "number") {
    throw new Error("migrate: could not count expenses_transfers rows");
  }
  const transfers = row.n;
  if (transfers > 0) {
    console.error(
      `migrate: refusing to upgrade ${dbPath}. Migration 0017 drops the expenses_transfers table, which holds ${transfers} settle-up transfer(s); that settle-up history would be lost. Settling now works per month. Export or record those transfers, delete them from expenses_transfers, then start again.`,
    );
    process.exit(1);
  }
}

try {
  migrate(db, { migrationsFolder: "./drizzle" });
} catch (error) {
  const violations = foreignKeyViolations(db);
  if (violations.length === 0) throw error;
  console.error(describeForeignKeyViolations(dbPath, violations));
  process.exit(1);
}

console.info(`migrate: applied migrations to ${dbPath}`);

// Runs on every boot, not just the 1.6 -> 1.7 upgrade: it is idempotent, and a
// client registered while an older image was still serving would otherwise be
// left unlinked and locked out.
//
// BETTER_AUTH_URL is optional in this schema but required by the server itself, so
// without it there is no resource identifier to link against. Skip rather than
// registering a resource under a made-up identifier that would never match.
if (env.BETTER_AUTH_URL === undefined) {
  console.warn("migrate: BETTER_AUTH_URL is unset, skipping the OAuth client resource backfill");
} else {
  const mcpResource = `${env.BETTER_AUTH_URL}/mcp`;
  const backfill = await linkExistingClientsToResource(db, mcpResource);
  if (backfill.resourceCreated) {
    console.info(`migrate: registered the MCP resource ${mcpResource}`);
  }
  if (backfill.clientsLinked > 0) {
    console.info(
      `migrate: linked ${backfill.clientsLinked} existing OAuth client(s) to ${mcpResource}`,
    );
  }
}
