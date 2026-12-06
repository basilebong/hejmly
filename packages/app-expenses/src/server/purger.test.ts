import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Db } from "@hejmly/core/server";
import { users } from "@hejmly/core/server/schema";
import { withTestAuth } from "@hejmly/core/server/test";
import { parseUserId } from "@hejmly/core/shared";
import { shutdownManager } from "bunqueue/client";
import { type Month, parseDay, parseMonth, SETTLEMENT_RETENTION_MS } from "../shared/index.ts";
import { createSettlementPurger, type SettlementPurger } from "./purger.ts";
import { createExpensesService } from "./service.ts";

const ANNA = parseUserId("u_anna");
const BASILE = parseUserId("u_basile");
const NOV = parseMonth("2026-11");
const SETTLED_AT = new Date("2026-12-10T12:00:00Z");
const DUE = new Date(SETTLED_AT.getTime() + SETTLEMENT_RETENTION_MS);

type StartOptions = { now?: () => Date; afterPurge?: (months: readonly Month[]) => void };

type Ctx = {
  db: Db;
  start: (opts?: StartOptions) => SettlementPurger;
  purged: Month[][];
};

const withPurger = async (fn: (ctx: Ctx) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), "hejmly-purge-"));
  const started: SettlementPurger[] = [];
  try {
    await withTestAuth({}, async ({ db }) => {
      const now = new Date();
      await db.insert(users).values([
        { id: ANNA, name: "Anna", email: "anna@example.com", createdAt: now, updatedAt: now },
        { id: BASILE, name: "Basile", email: "basile@example.com", createdAt: now, updatedAt: now },
      ]);
      const service = createExpensesService(db, {
        isMember: () => true,
        currency: "CHF",
        timeZone: "Europe/Zurich",
        now: () => SETTLED_AT,
      });
      const created = await service.createExpense(ANNA, {
        date: parseDay("2026-11-03"),
        description: "Sofa",
        amount: 120000,
        paidBy: BASILE,
        split: "equal",
      });
      if (created.kind === "err") throw new Error("expense not created");
      const settled = await service.settleMonth(ANNA, NOV, null);
      if (settled.kind === "err") throw new Error("month not settled");
      const purged: Month[][] = [];
      const start = (opts: StartOptions = {}) => {
        const purger = createSettlementPurger({
          service,
          dataPath: join(dir, "jobs.db"),
          now: opts.now ?? (() => SETTLED_AT),
          afterPurge:
            opts.afterPurge ??
            ((months) => {
              purged.push([...months]);
            }),
        });
        started.push(purger);
        return purger;
      };
      try {
        await fn({ db, start, purged });
      } finally {
        for (const purger of started) await purger.close();
        shutdownManager();
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const itemCount = (db: Db) => db.$client.query("SELECT COUNT(*) AS n FROM expenses_items").get();

describe("createSettlementPurger", () => {
  test("nothing happens before a settled month is due", async () => {
    await withPurger(async ({ db, start, purged }) => {
      const purger = start();
      expect(await purger.runAt(new Date(DUE.getTime() - 1))).toEqual({ months: [] });
      expect(purged).toEqual([]);
      expect(itemCount(db)).toEqual({ n: 1 });
    });
  });

  test("a due month is purged once, then cleanup runs; repeats find nothing", async () => {
    await withPurger(async ({ db, start, purged }) => {
      const purger = start();
      expect(await purger.runAt(DUE)).toEqual({ months: [NOV] });
      expect(await purger.runAt(DUE)).toEqual({ months: [] });
      expect(purged).toEqual([[NOV]]);
      expect(itemCount(db)).toEqual({ n: 0 });
    });
  });

  test("logs which months were purged and nothing about their contents", async () => {
    await withPurger(async ({ start }) => {
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        await start().runAt(DUE);
        expect(info.mock.calls).toEqual([
          ["expenses: deleted the details of settled months", { months: [NOV] }],
        ]);
      } finally {
        info.mockRestore();
      }
    });
  });

  test("runs once at startup, so a restart never waits a full interval", async () => {
    await withPurger(async ({ db, start, purged }) => {
      start({ now: () => DUE });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(purged).toEqual([[NOV]]);
      expect(itemCount(db)).toEqual({ n: 0 });
    });
  });

  test("a failing cleanup is logged, not thrown, and the purge stands", async () => {
    await withPurger(async ({ db, start }) => {
      const error = spyOn(console, "error").mockImplementation(() => {});
      const info = spyOn(console, "info").mockImplementation(() => {});
      const purger = start({
        afterPurge: () => {
          throw new TypeError("disk full");
        },
      });
      try {
        expect(await purger.runAt(DUE)).toEqual({ months: [NOV] });
        expect(itemCount(db)).toEqual({ n: 0 });
        expect(error.mock.calls).toEqual([
          ["expenses: cleanup after purge failed", { error: "TypeError" }],
        ]);
      } finally {
        error.mockRestore();
        info.mockRestore();
      }
    });
  });
});
