import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Db } from "@hejmly/core/server";
import { users } from "@hejmly/core/server/schema";
import { withTestAuth } from "@hejmly/core/server/test";
import { parseUserId } from "@hejmly/core/shared";
import { shutdownManager } from "bunqueue/client";
import { parseDay, parseMonth, SETTLEMENT_RETENTION_MS } from "../shared/index.ts";
import { type CheckpointOutcome, createSettlementPurger, type SettlementPurger } from "./purger.ts";
import { createExpensesService } from "./service.ts";

const ANNA = parseUserId("u_anna");
const BASILE = parseUserId("u_basile");
const NOV = parseMonth("2026-11");
const SETTLED_AT = new Date("2026-12-10T12:00:00Z");
const DUE = new Date(SETTLED_AT.getTime() + SETTLEMENT_RETENTION_MS);

type StartOptions = {
  now?: () => Date;
  checkpoint?: () => CheckpointOutcome;
  pruneExpired?: () => void;
};

type Ctx = {
  db: Db;
  start: (opts?: StartOptions) => Promise<SettlementPurger>;
  calls: { checkpoints: number; prunes: number };
};

const DONE: CheckpointOutcome = { kind: "done" };
const BUSY: CheckpointOutcome = { kind: "busy" };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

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
      const settled = await service.settleMonth(ANNA, NOV, {
        kind: "owes",
        from: ANNA,
        to: BASILE,
        amount: 60000,
      });
      if (settled.kind === "err") throw new Error("month not settled");
      const calls = { checkpoints: 0, prunes: 0 };
      const start = async (opts: StartOptions = {}) => {
        const purger = createSettlementPurger({
          service,
          dataPath: join(dir, "jobs.db"),
          now: opts.now ?? (() => SETTLED_AT),
          pruneExpired: () => {
            calls.prunes += 1;
            opts.pruneExpired?.();
          },
          checkpoint: () => {
            calls.checkpoints += 1;
            return opts.checkpoint === undefined ? DONE : opts.checkpoint();
          },
        });
        started.push(purger);
        await tick();
        return purger;
      };
      try {
        await fn({ db, start, calls });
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
    await withPurger(async ({ db, start, calls }) => {
      const purger = await start();
      calls.checkpoints = 0;
      calls.prunes = 0;
      expect(await purger.runAt(new Date(DUE.getTime() - 1))).toEqual({
        months: [],
        salaryMonths: [],
        cleanupPending: false,
      });
      expect(calls).toEqual({ checkpoints: 0, prunes: 0 });
      expect(itemCount(db)).toEqual({ n: 1 });
    });
  });

  test("a due month is purged once, then cleanup runs; repeats find nothing", async () => {
    await withPurger(async ({ db, start, calls }) => {
      const purger = await start();
      calls.checkpoints = 0;
      calls.prunes = 0;
      expect(await purger.runAt(DUE)).toEqual({
        months: [NOV],
        salaryMonths: [],
        cleanupPending: false,
      });
      expect(await purger.runAt(DUE)).toEqual({
        months: [],
        salaryMonths: [],
        cleanupPending: false,
      });
      expect(calls).toEqual({ checkpoints: 1, prunes: 1 });
      expect(itemCount(db)).toEqual({ n: 0 });
    });
  });

  test("logs which months were purged and nothing about their contents", async () => {
    await withPurger(async ({ start }) => {
      const purger = await start();
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        await purger.runAt(DUE);
        expect(info.mock.calls).toEqual([
          ["expenses: deleted the details of settled months", { months: [NOV] }],
        ]);
      } finally {
        info.mockRestore();
      }
    });
  });

  test("runs once at startup, so a restart never waits a full interval", async () => {
    await withPurger(async ({ db, start, calls }) => {
      await start({ now: () => DUE });
      expect(calls).toEqual({ checkpoints: 1, prunes: 1 });
      expect(itemCount(db)).toEqual({ n: 0 });
    });
  });

  test("startup cleans up even when nothing is due, in case the last run stopped short", async () => {
    await withPurger(async ({ db, start, calls }) => {
      await start();
      expect(calls).toEqual({ checkpoints: 1, prunes: 1 });
      expect(itemCount(db)).toEqual({ n: 1 });
    });
  });

  test("a busy checkpoint is retried on every check, logged once, and its completion logged", async () => {
    await withPurger(async ({ start, calls }) => {
      const outcomes: CheckpointOutcome[] = [];
      const purger = await start({ checkpoint: () => outcomes.shift() ?? DONE });
      outcomes.push(BUSY, BUSY, BUSY, DONE);
      calls.checkpoints = 0;
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        expect(await purger.runAt(DUE)).toEqual({
          months: [NOV],
          salaryMonths: [],
          cleanupPending: true,
        });
        for (let i = 0; i < 2; i += 1) {
          expect(await purger.runAt(DUE)).toEqual({
            months: [],
            salaryMonths: [],
            cleanupPending: true,
          });
        }
        expect(await purger.runAt(DUE)).toEqual({
          months: [],
          salaryMonths: [],
          cleanupPending: false,
        });
        expect(await purger.runAt(DUE)).toEqual({
          months: [],
          salaryMonths: [],
          cleanupPending: false,
        });
        expect(calls.checkpoints).toBe(4);
        expect(warn.mock.calls).toEqual([
          [
            "expenses: WAL checkpoint after purge is blocked by a reader; retrying on every check",
            { months: [NOV] },
          ],
        ]);
        expect(info.mock.calls).toEqual([
          ["expenses: deleted the details of settled months", { months: [NOV] }],
          ["expenses: WAL checkpoint after purge completed", { months: [NOV] }],
        ]);
      } finally {
        warn.mockRestore();
        info.mockRestore();
      }
    });
  });

  test("a purge while the checkpoint is already blocked warns again, naming the new months", async () => {
    await withPurger(async ({ start }) => {
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        const purger = await start({ checkpoint: () => BUSY });
        await purger.runAt(new Date(DUE.getTime() - 1));
        await purger.runAt(DUE);
        await purger.runAt(DUE);
        expect(warn.mock.calls).toEqual([
          [
            "expenses: WAL checkpoint after purge is blocked by a reader; retrying on every check",
            { months: [] },
          ],
          [
            "expenses: WAL checkpoint after purge is blocked by a reader; retrying on every check",
            { months: [NOV] },
          ],
        ]);
      } finally {
        warn.mockRestore();
        info.mockRestore();
      }
    });
  });

  test("expired idempotency rows are pruned on every check, even while the checkpoint is busy", async () => {
    await withPurger(async ({ start, calls }) => {
      const purger = await start({ checkpoint: () => BUSY });
      calls.prunes = 0;
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        await purger.runAt(DUE);
        await purger.runAt(DUE);
        await purger.runAt(DUE);
        expect(calls.prunes).toBe(3);
      } finally {
        warn.mockRestore();
        info.mockRestore();
      }
    });
  });

  test("a failing prune is logged and does not skip the checkpoint, and is retried", async () => {
    await withPurger(async ({ start, calls }) => {
      let fail = false;
      const purger = await start({
        pruneExpired: () => {
          if (fail) throw new RangeError("locked");
        },
      });
      fail = true;
      calls.checkpoints = 0;
      calls.prunes = 0;
      const error = spyOn(console, "error").mockImplementation(() => {});
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        expect(await purger.runAt(DUE)).toEqual({
          months: [NOV],
          salaryMonths: [],
          cleanupPending: true,
        });
        expect(calls).toEqual({ checkpoints: 1, prunes: 1 });
        expect(error.mock.calls).toEqual([
          ["expenses: pruning expired idempotency rows failed", { error: "RangeError" }],
        ]);
        fail = false;
        expect(await purger.runAt(DUE)).toEqual({
          months: [],
          salaryMonths: [],
          cleanupPending: false,
        });
        expect(calls).toEqual({ checkpoints: 2, prunes: 2 });
      } finally {
        error.mockRestore();
        info.mockRestore();
      }
    });
  });

  test("a failing checkpoint is logged, not thrown, the purge stands and it is retried", async () => {
    await withPurger(async ({ db, start, calls }) => {
      let fail = false;
      const purger = await start({
        checkpoint: () => {
          if (fail) throw new TypeError("disk full");
          return DONE;
        },
      });
      fail = true;
      calls.checkpoints = 0;
      const error = spyOn(console, "error").mockImplementation(() => {});
      const info = spyOn(console, "info").mockImplementation(() => {});
      try {
        expect(await purger.runAt(DUE)).toEqual({
          months: [NOV],
          salaryMonths: [],
          cleanupPending: true,
        });
        expect(itemCount(db)).toEqual({ n: 0 });
        expect(error.mock.calls).toEqual([
          ["expenses: WAL checkpoint after purge failed", { error: "TypeError", months: [NOV] }],
        ]);
        fail = false;
        expect(await purger.runAt(DUE)).toEqual({
          months: [],
          salaryMonths: [],
          cleanupPending: false,
        });
        expect(calls.checkpoints).toBe(2);
      } finally {
        error.mockRestore();
        info.mockRestore();
      }
    });
  });
});
