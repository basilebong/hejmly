import { describe, expect, test } from "bun:test";
import type { Db } from "@hejmly/core/server";
import { users } from "@hejmly/core/server/schema";
import { withTestAuth } from "@hejmly/core/server/test";
import { parseUserId } from "@hejmly/core/shared";
import * as v from "valibot";
import {
  type CreateExpenseInput,
  type ExpensesError,
  FingerprintSchema,
  type ImportRow,
  parseDay,
  parseExpenseId,
  parseMonth,
  SETTLEMENT_RETENTION_MS,
} from "../shared/index.ts";
import { createExpensesService, type ExpensesService } from "./service.ts";

const ANNA = parseUserId("u_anna");
const BASILE = parseUserId("u_basile");
const EVE = parseUserId("u_eve");
const MEMBERS = new Set(["anna@example.com", "basile@example.com"]);
const DEC = parseMonth("2026-12");
const NOV = parseMonth("2026-11");
const OCT = parseMonth("2026-10");
const SEP = parseMonth("2026-09");
const START = new Date("2026-12-10T12:00:00Z");

type Clock = { now: Date; advance: (ms: number) => void };

const clock = (): Clock => {
  const c: Clock = {
    now: START,
    advance: (ms) => {
      c.now = new Date(c.now.getTime() + ms);
    },
  };
  return c;
};

const fp = (c: string) => v.parse(FingerprintSchema, c.repeat(64));

const seed = async (db: Db, who: readonly ("anna" | "basile" | "eve")[]): Promise<void> => {
  const now = new Date();
  const all = {
    anna: { id: ANNA, name: "Anna", email: "anna@example.com" },
    basile: { id: BASILE, name: "Basile", email: "basile@example.com" },
    eve: { id: EVE, name: "Eve", email: "eve@example.com" },
  };
  await db
    .insert(users)
    .values(who.map((w) => ({ ...all[w], emailVerified: true, createdAt: now, updatedAt: now })));
};

const withService = async (
  fn: (service: ExpensesService, db: Db, time: Clock) => Promise<void>,
  who: readonly ("anna" | "basile" | "eve")[] = ["anna", "basile", "eve"],
): Promise<void> => {
  await withTestAuth({}, async ({ db }) => {
    await seed(db, who);
    const time = clock();
    const service = createExpensesService(db, {
      isMember: (email) => email !== null && MEMBERS.has(email),
      currency: "CHF",
      timeZone: "Europe/Zurich",
      now: () => time.now,
    });
    await fn(service, db, time);
  });
};

const sofa: CreateExpenseInput = {
  date: parseDay("2026-11-03"),
  description: "Sofa",
  amount: 120000,
  paidBy: BASILE,
  split: "equal",
};

const row = (over: Partial<ImportRow> = {}): ImportRow => ({
  date: parseDay("2026-11-05"),
  description: "Coop",
  amount: 5000,
  split: "income",
  fingerprint: fp("a"),
  ...over,
});

const okValue = <T, E>(r: { kind: "ok"; value: T } | { kind: "err"; error: E }): T => {
  if (r.kind === "err") throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
};

describe("household pair", () => {
  test("refuses to work until exactly two members have accounts", async () => {
    await withService(
      async (service) => {
        expect(await service.overview(BASILE)).toEqual({
          kind: "err",
          error: { kind: "not_a_pair", members: 1 },
        });
      },
      ["basile", "eve"],
    );
  });

  test("someone outside the pair is refused, even with a user row", async () => {
    await withService(async (service) => {
      expect(await service.overview(EVE)).toEqual({
        kind: "err",
        error: { kind: "not_a_partner" },
      });
      expect(await service.createExpense(EVE, sofa)).toEqual({
        kind: "err",
        error: { kind: "not_a_partner" },
      });
    });
  });

  test("the overview names both partners and the viewer", async () => {
    await withService(async (service) => {
      const o = okValue(await service.overview(BASILE));
      expect(o.me).toBe(BASILE);
      expect(o.currency).toBe("CHF");
      expect(o.partners.map((p) => p.name).sort()).toEqual(["Anna", "Basile"]);
    });
  });
});

describe("pinned household", () => {
  const serviceFor = (db: Db, emails: readonly string[], currency = "CHF") =>
    createExpensesService(db, {
      isMember: (email) => email !== null && emails.includes(email),
      currency,
      timeZone: "Europe/Zurich",
    });

  test("once money is recorded the pair is pinned; a changed allowlist never inherits the history", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.setSalary(ANNA, NOV, 543210));
      const changed = serviceFor(db, ["basile@example.com", "eve@example.com"]);
      const refused = { kind: "err", error: { kind: "household_changed" } } as const;
      expect(await changed.overview(EVE)).toEqual(refused);
      expect(await changed.month(EVE, NOV)).toEqual(refused);
      expect(await changed.knownFingerprints(EVE, BASILE)).toEqual(refused);
      expect(await changed.createExpense(EVE, { ...sofa, paidBy: EVE })).toEqual(refused);
    });
  });

  test("before anything is recorded nothing is pinned", async () => {
    await withService(async (service, db) => {
      okValue(await service.overview(ANNA));
      const changed = serviceFor(db, ["basile@example.com", "eve@example.com"]);
      expect(okValue(await changed.overview(EVE)).me).toBe(EVE);
    });
  });

  test("the currency is pinned with the pair: stored amounts are never reread in another one", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(ANNA, sofa));
      const euro = serviceFor(db, [...MEMBERS], "EUR");
      expect(await euro.overview(ANNA)).toEqual({
        kind: "err",
        error: { kind: "currency_changed", stored: "CHF" },
      });
    });
  });
});

describe("expenses", () => {
  test("create, then the month shows it and the ledger owes half", async () => {
    await withService(async (service) => {
      const created = okValue(await service.createExpense(ANNA, sofa));
      expect(created).toMatchObject({
        description: "Sofa",
        amount: 120000,
        paidBy: BASILE,
        split: "equal",
        origin: "manual",
        createdBy: { kind: "user", id: ANNA, name: "Anna" },
      });
      const month = okValue(await service.month(BASILE, NOV));
      expect(month.expenses.map((e) => e.id)).toEqual([created.id]);
      const o = okValue(await service.overview(BASILE));
      expect(o.ledger.balance).toEqual({ kind: "owes", from: ANNA, to: BASILE, amount: 60000 });
    });
  });

  test("the payer must be one of the pair", async () => {
    await withService(async (service) => {
      expect(await service.createExpense(BASILE, { ...sofa, paidBy: EVE })).toEqual({
        kind: "err",
        error: { kind: "partner_not_found", id: EVE },
      });
    });
  });

  test("changing the date moves the expense to the new month", async () => {
    await withService(async (service) => {
      const created = okValue(await service.createExpense(BASILE, sofa));
      okValue(await service.updateExpense(BASILE, created.id, { date: parseDay("2026-10-31") }));
      expect(okValue(await service.month(BASILE, NOV)).expenses).toHaveLength(0);
      expect(okValue(await service.month(BASILE, OCT)).expenses).toHaveLength(1);
    });
  });

  test("an imported expense keeps its payer: the statement it came from is theirs", async () => {
    await withService(async (service) => {
      okValue(await service.importRows(ANNA, { paidBy: ANNA, rows: [row()] }));
      const [imported] = okValue(await service.month(ANNA, NOV)).expenses;
      if (imported === undefined) throw new Error("expected the imported row");
      expect(await service.updateExpense(BASILE, imported.id, { paidBy: BASILE })).toEqual({
        kind: "err",
        error: {
          kind: "invalid_input",
          message: "An imported expense keeps the payer of the statement it came from.",
        },
      });
      const renamed = okValue(
        await service.updateExpense(BASILE, imported.id, { paidBy: ANNA, description: "Coop" }),
      );
      expect(renamed.paidBy).toBe(ANNA);
      const again = okValue(await service.importRows(ANNA, { paidBy: ANNA, rows: [row()] }));
      expect(again).toEqual({ created: 0, skipped: 1, createdAt: START.getTime() });
    });
  });

  test("update and remove report unknown ids", async () => {
    await withService(async (service) => {
      const id = parseExpenseId("nope");
      expect(await service.updateExpense(BASILE, id, { amount: 1 })).toEqual({
        kind: "err",
        error: { kind: "expense_not_found", id },
      });
      expect(await service.removeExpense(BASILE, id)).toEqual({
        kind: "err",
        error: { kind: "expense_not_found", id },
      });
    });
  });

  test("remove deletes it", async () => {
    await withService(async (service) => {
      const created = okValue(await service.createExpense(BASILE, sofa));
      expect(await service.removeExpense(ANNA, created.id)).toEqual({
        kind: "ok",
        value: { id: created.id },
      });
      expect(okValue(await service.month(BASILE, NOV)).expenses).toHaveLength(0);
    });
  });
});

describe("added between", () => {
  test("lists what the viewer added in the window, still there, oldest first", async () => {
    await withService(async (service, _db, time) => {
      const from = time.now.getTime();
      const sofaAdded = okValue(await service.createExpense(BASILE, sofa));
      time.advance(1000);
      okValue(
        await service.importRows(BASILE, {
          paidBy: ANNA,
          rows: [row(), row({ date: parseDay("2026-10-30"), fingerprint: fp("b") })],
        }),
      );
      const gone = okValue(await service.createExpense(BASILE, { ...sofa, description: "Oops" }));
      okValue(await service.removeExpense(BASILE, gone.id));
      okValue(await service.createExpense(ANNA, sofa));
      time.advance(1000);
      const to = time.now.getTime();
      okValue(await service.createExpense(BASILE, sofa));

      const added = okValue(await service.addedBetween(BASILE, from, to));
      expect(added.map((a) => a.month)).toEqual([NOV, NOV, OCT]);
      expect(added[0]?.id).toBe(sofaAdded.id);
      expect(Object.keys(added[0] ?? {}).sort()).toEqual(["id", "month"]);
      expect(okValue(await service.addedBetween(ANNA, from, to))).toHaveLength(1);
    });
  });

  test("goes through the pair check like every other read", async () => {
    await withService(async (service) => {
      expect(await service.addedBetween(EVE, 0, Date.now())).toEqual({
        kind: "err",
        error: { kind: "not_a_partner" },
      });
    });
  });
});

describe("import", () => {
  test("creates the selected rows and skips ones already imported for that payer", async () => {
    await withService(async (service) => {
      expect(
        okValue(
          await service.importRows(BASILE, {
            paidBy: BASILE,
            rows: [row(), row({ fingerprint: fp("b") })],
          }),
        ),
      ).toEqual({ created: 2, skipped: 0, createdAt: START.getTime() });
      expect(
        okValue(
          await service.importRows(BASILE, {
            paidBy: BASILE,
            rows: [row(), row({ fingerprint: fp("c") })],
          }),
        ),
      ).toEqual({ created: 1, skipped: 1, createdAt: START.getTime() });
      const imported = okValue(await service.month(BASILE, NOV)).expenses;
      expect(imported).toHaveLength(3);
      expect(imported.every((e) => e.origin === "import")).toBe(true);
    });
  });

  test("the same fingerprint for the other partner's statement is a different line", async () => {
    await withService(async (service) => {
      okValue(await service.importRows(BASILE, { paidBy: BASILE, rows: [row()] }));
      expect(okValue(await service.importRows(BASILE, { paidBy: ANNA, rows: [row()] }))).toEqual({
        created: 1,
        skipped: 0,
        createdAt: START.getTime(),
      });
    });
  });

  test("an import is all-or-nothing when the payer is not a partner", async () => {
    await withService(async (service) => {
      expect(await service.importRows(BASILE, { paidBy: EVE, rows: [row()] })).toEqual({
        kind: "err",
        error: { kind: "partner_not_found", id: EVE },
      });
      expect(okValue(await service.month(BASILE, NOV)).expenses).toHaveLength(0);
    });
  });

  test("lists the fingerprints already imported for a payer, so the check runs on the device", async () => {
    await withService(async (service) => {
      okValue(
        await service.importRows(BASILE, {
          paidBy: BASILE,
          rows: [row(), row({ fingerprint: fp("b") })],
        }),
      );
      okValue(await service.createExpense(BASILE, sofa));
      expect(okValue(await service.knownFingerprints(BASILE, BASILE)).sort()).toEqual([
        fp("a"),
        fp("b"),
      ]);
      expect(okValue(await service.knownFingerprints(BASILE, ANNA))).toEqual([]);
      expect(await service.knownFingerprints(BASILE, EVE)).toEqual({
        kind: "err",
        error: { kind: "partner_not_found", id: EVE },
      });
    });
  });
});

describe("salaries", () => {
  test("each partner sets their own; the month splits by them", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(BASILE, { ...sofa, split: "income", amount: 100000 }));
      okValue(await service.setSalary(BASILE, NOV, 600000));
      let o = okValue(await service.overview(ANNA));
      expect(o.ledger.waitingMonths).toEqual([NOV]);
      okValue(await service.setSalary(ANNA, NOV, 400000));
      o = okValue(await service.overview(ANNA));
      expect(o.ledger.waitingMonths).toEqual([]);
      expect(o.ledger.balance).toEqual({ kind: "owes", from: ANNA, to: BASILE, amount: 40000 });
    });
  });

  test("setting again replaces the month's salary", async () => {
    await withService(async (service) => {
      okValue(await service.setSalary(BASILE, NOV, 1));
      okValue(await service.setSalary(BASILE, NOV, 2));
      expect(okValue(await service.month(BASILE, NOV)).salaries).toEqual([
        { userId: BASILE, month: NOV, amount: 2 },
      ]);
    });
  });

  test("lastSalary is the viewer's most recent salary before the month", async () => {
    await withService(async (service) => {
      okValue(await service.setSalary(BASILE, parseMonth("2026-08"), 1));
      okValue(await service.setSalary(BASILE, OCT, 2));
      okValue(await service.setSalary(ANNA, OCT, 3));
      expect(okValue(await service.month(BASILE, NOV)).lastSalary).toEqual({
        userId: BASILE,
        month: OCT,
        amount: 2,
      });
      expect(okValue(await service.month(BASILE, parseMonth("2026-08"))).lastSalary).toBeNull();
    });
  });

  test("an outsider cannot set a salary", async () => {
    await withService(async (service) => {
      expect(await service.setSalary(EVE, NOV, 1)).toEqual({
        kind: "err",
        error: { kind: "not_a_partner" },
      });
    });
  });
});

const errOf = <T, E>(r: { kind: "ok"; value: T } | { kind: "err"; error: E }): E => {
  if (r.kind === "ok") throw new Error(`expected err, got ${JSON.stringify(r.value)}`);
  return r.error;
};

const ANNA_OWES_HALF_SOFA = { kind: "owes", from: ANNA, to: BASILE, amount: 60000 } as const;

const seenBalance = async (service: ExpensesService, month: typeof NOV) =>
  okValue(await service.month(ANNA, month)).summary.balance;

const seenSettleable = async (service: ExpensesService) =>
  okValue(await service.overview(ANNA)).ledger.settleable;

describe("clock and time zone", () => {
  test("timestamps come from the injected clock", async () => {
    await withService(async (service) => {
      const created = okValue(await service.createExpense(ANNA, sofa));
      expect(created.createdAt).toBe(START.getTime());
      expect(created.updatedAt).toBe(START.getTime());
    });
  });

  test("the current month is the household's, not the server's", async () => {
    await withTestAuth({}, async ({ db }) => {
      await seed(db, ["anna", "basile"]);
      const lastNightInUtc = new Date("2026-11-30T23:30:00Z");
      const serviceIn = (timeZone: string) =>
        createExpensesService(db, {
          isMember: (email) => email !== null && MEMBERS.has(email),
          currency: "CHF",
          timeZone,
          now: () => lastNightInUtc,
        });
      okValue(await serviceIn("UTC").createExpense(ANNA, sofa));
      expect(okValue(await serviceIn("UTC").overview(ANNA)).ledger.settleable.months).toEqual([]);
      expect(
        okValue(await serviceIn("Europe/Zurich").overview(ANNA)).ledger.settleable.months,
      ).toEqual([NOV]);
    });
  });

  test("overview and month say which month it is for the household", async () => {
    await withTestAuth({}, async ({ db }) => {
      await seed(db, ["anna", "basile"]);
      const lastNightInUtc = new Date("2026-11-30T23:30:00Z");
      const serviceIn = (timeZone: string) =>
        createExpensesService(db, {
          isMember: (email) => email !== null && MEMBERS.has(email),
          currency: "CHF",
          timeZone,
          now: () => lastNightInUtc,
        });
      expect(okValue(await serviceIn("UTC").overview(ANNA)).currentMonth).toBe(NOV);
      expect(okValue(await serviceIn("Europe/Zurich").overview(ANNA)).currentMonth).toBe(DEC);
      expect(okValue(await serviceIn("Europe/Zurich").month(ANNA, OCT)).currentMonth).toBe(DEC);
    });
  });
});

describe("settling a month", () => {
  test("locks in the month's balance; the open balance no longer counts it", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-12-01") }));
      const before = okValue(await service.overview(BASILE));
      expect(before.ledger.settleable).toEqual({ months: [NOV], balance: ANNA_OWES_HALF_SOFA });
      const settled = okValue(await service.settleMonth(ANNA, NOV, ANNA_OWES_HALF_SOFA));
      expect(settled.status).toEqual({
        kind: "settled",
        settledAt: START.getTime(),
        purgeAt: START.getTime() + SETTLEMENT_RETENTION_MS,
        settlement: ANNA_OWES_HALF_SOFA,
      });
      const after = okValue(await service.overview(BASILE));
      expect(after.ledger.balance).toEqual(ANNA_OWES_HALF_SOFA);
      expect(after.ledger.settleable).toEqual({ months: [], balance: { kind: "even" } });
      expect(after.ledger.months.map((m) => [m.month, m.status.kind])).toEqual([
        [DEC, "open"],
        [NOV, "settled"],
      ]);
      expect(okValue(await service.month(BASILE, NOV)).summary.status).toEqual(settled.status);
    });
  });

  test("an even month settles with nothing to pay", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.createExpense(ANNA, { ...sofa, paidBy: ANNA }));
      const settled = okValue(await service.settleMonth(ANNA, NOV, { kind: "even" }));
      expect(settled.status.kind).toBe("settled");
      expect(
        db.$client
          .query("SELECT from_user_id, to_user_id, amount, total FROM expenses_settlements")
          .all(),
      ).toEqual([{ from_user_id: null, to_user_id: null, amount: 0, total: 240000 }]);
    });
  });

  test("says why a month cannot be settled", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-12-02") }));
      okValue(await service.createExpense(ANNA, { ...sofa, split: "income" }));
      const reason = async (month: typeof NOV) =>
        errOf(await service.settleMonth(BASILE, month, { kind: "even" }));
      expect(await reason(DEC)).toEqual({
        kind: "month_not_settleable",
        month: DEC,
        reason: "not_ended",
      });
      expect(await reason(SEP)).toEqual({
        kind: "month_not_settleable",
        month: SEP,
        reason: "empty",
      });
      expect(await reason(NOV)).toEqual({
        kind: "month_not_settleable",
        month: NOV,
        reason: "waiting",
      });
      okValue(await service.setSalary(ANNA, NOV, 1));
      okValue(await service.setSalary(BASILE, NOV, 1));
      okValue(await service.settleMonth(BASILE, NOV, ANNA_OWES_HALF_SOFA));
      expect(await reason(NOV)).toEqual({
        kind: "month_not_settleable",
        month: NOV,
        reason: "settled",
      });
    });
  });

  test("refuses when the balance changed since the person looked", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(ANNA, sofa));
      expect(await service.settleMonth(ANNA, NOV, { kind: "even" })).toEqual({
        kind: "err",
        error: {
          kind: "settlement_stale",
          expected: { kind: "even" },
          actual: ANNA_OWES_HALF_SOFA,
        },
      });
      expect(db.$client.query("SELECT COUNT(*) AS n FROM expenses_settlements").get()).toEqual({
        n: 0,
      });
    });
  });

  test("only a partner can settle", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, sofa));
      expect(await service.settleMonth(EVE, NOV, ANNA_OWES_HALF_SOFA)).toEqual({
        kind: "err",
        error: { kind: "not_a_partner" },
      });
      expect(await service.settleAll(EVE, { months: [NOV], balance: ANNA_OWES_HALF_SOFA })).toEqual(
        {
          kind: "err",
          error: { kind: "not_a_partner" },
        },
      );
      expect(await service.unsettleMonth(EVE, NOV)).toEqual({
        kind: "err",
        error: { kind: "not_a_partner" },
      });
    });
  });
});

describe("settling everything", () => {
  test("settles every ended, final month at once", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(
        await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-10-03"), amount: 2000 }),
      );
      okValue(await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-12-03") }));
      okValue(
        await service.createExpense(ANNA, {
          ...sofa,
          date: parseDay("2026-09-03"),
          split: "income",
        }),
      );
      const expected = { ...ANNA_OWES_HALF_SOFA, amount: 61000 };
      expect(await seenSettleable(service)).toEqual({ months: [NOV, OCT], balance: expected });
      const settled = okValue(
        await service.settleAll(BASILE, { months: [OCT, NOV], balance: expected }),
      );
      expect(settled.map((s) => [s.month, s.status.kind])).toEqual([
        [NOV, "settled"],
        [OCT, "settled"],
      ]);
      const o = okValue(await service.overview(ANNA));
      expect(o.ledger.settleable.months).toEqual([]);
      expect(o.ledger.months.map((m) => m.status.kind)).toEqual([
        "open",
        "settled",
        "settled",
        "open",
      ]);
    });
  });

  test("nothing to settle, and a stale balance, are refused", async () => {
    await withService(async (service) => {
      expect(await service.settleAll(BASILE, { months: [], balance: { kind: "even" } })).toEqual({
        kind: "err",
        error: { kind: "nothing_to_settle" },
      });
      okValue(await service.createExpense(ANNA, sofa));
      expect(
        errOf(await service.settleAll(BASILE, { months: [NOV], balance: { kind: "even" } })),
      ).toEqual({
        kind: "settlement_stale",
        expected: { kind: "even" },
        actual: ANNA_OWES_HALF_SOFA,
      });
      expect(okValue(await service.overview(ANNA)).ledger.settleable.months).toEqual([NOV]);
    });
  });

  test("refuses when the months changed, even if the combined balance did not", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(ANNA, sofa));
      const seen = await seenSettleable(service);
      expect(seen).toEqual({ months: [NOV], balance: ANNA_OWES_HALF_SOFA });
      const august = { ...sofa, date: parseDay("2026-08-10"), amount: 5000 };
      okValue(await service.createExpense(BASILE, { ...august, paidBy: BASILE }));
      okValue(await service.createExpense(BASILE, { ...august, paidBy: ANNA }));
      expect(await seenSettleable(service)).toEqual({
        months: [NOV, parseMonth("2026-08")],
        balance: ANNA_OWES_HALF_SOFA,
      });
      expect(errOf(await service.settleAll(ANNA, seen))).toEqual({
        kind: "settlement_stale",
        expected: ANNA_OWES_HALF_SOFA,
        actual: ANNA_OWES_HALF_SOFA,
      });
      expect(db.$client.query("SELECT COUNT(*) AS n FROM expenses_settlements").get()).toEqual({
        n: 0,
      });
    });
  });

  test("the months are compared as a set, whatever order they were shown in", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(
        await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-10-03"), amount: 2000 }),
      );
      const seen = await seenSettleable(service);
      const settled = okValue(
        await service.settleAll(ANNA, {
          months: [...seen.months].reverse(),
          balance: seen.balance,
        }),
      );
      expect(settled.map((s) => s.month)).toEqual([NOV, OCT]);
    });
  });
});

describe("settled months are locked", () => {
  const locked = (
    month: typeof NOV,
    status: "settled" | "archived" = "settled",
  ): { kind: "err"; error: ExpensesError } => ({
    kind: "err",
    error: { kind: "month_locked", months: [{ month, status }] },
  });

  test("no expense can be added, changed, moved in or out, or removed", async () => {
    await withService(async (service) => {
      const inNov = okValue(await service.createExpense(ANNA, sofa));
      const inDec = okValue(
        await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-12-01") }),
      );
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      expect(await service.createExpense(ANNA, sofa)).toEqual(locked(NOV));
      expect(await service.updateExpense(ANNA, inNov.id, { amount: 1 })).toEqual(locked(NOV));
      expect(await service.updateExpense(ANNA, inNov.id, { date: parseDay("2026-12-02") })).toEqual(
        locked(NOV),
      );
      expect(await service.updateExpense(ANNA, inDec.id, { date: parseDay("2026-11-02") })).toEqual(
        locked(NOV),
      );
      expect(await service.removeExpense(ANNA, inNov.id)).toEqual(locked(NOV));
      okValue(await service.updateExpense(ANNA, inDec.id, { amount: 1 }));
    });
  });

  test("an import touching a locked month is refused whole, naming the months", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-10-01") }));
      okValue(await service.settleAll(ANNA, await seenSettleable(service)));
      expect(
        await service.importRows(BASILE, {
          paidBy: BASILE,
          rows: [
            row({ date: parseDay("2026-12-01") }),
            row({ date: parseDay("2026-11-30"), fingerprint: fp("b") }),
            row({ date: parseDay("2026-10-30"), fingerprint: fp("c") }),
          ],
        }),
      ).toEqual({
        kind: "err",
        error: {
          kind: "month_locked",
          months: [
            { month: OCT, status: "settled" },
            { month: NOV, status: "settled" },
          ],
        },
      });
      expect(okValue(await service.month(BASILE, DEC)).expenses).toHaveLength(0);
    });
  });

  test("salaries of a settled month cannot change", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      expect(await service.setSalary(ANNA, NOV, 1)).toEqual(locked(NOV));
      okValue(await service.setSalary(ANNA, DEC, 1));
    });
  });
});

describe("unsettling", () => {
  test("reopens a settled month while its details are still kept", async () => {
    await withService(async (service, _db, time) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      time.advance(SETTLEMENT_RETENTION_MS - 1);
      const reopened = okValue(await service.unsettleMonth(BASILE, NOV));
      expect(reopened.status).toEqual({ kind: "open" });
      expect(okValue(await service.overview(ANNA)).ledger.balance).toEqual(ANNA_OWES_HALF_SOFA);
      okValue(await service.createExpense(ANNA, sofa));
    });
  });

  test("an open month is not settled, and a month due for deletion is archived", async () => {
    await withService(async (service, _db, time) => {
      okValue(await service.createExpense(ANNA, sofa));
      expect(await service.unsettleMonth(ANNA, NOV)).toEqual({
        kind: "err",
        error: { kind: "month_not_settled", month: NOV },
      });
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      time.advance(SETTLEMENT_RETENTION_MS);
      expect(await service.unsettleMonth(ANNA, NOV)).toEqual({
        kind: "err",
        error: { kind: "month_archived", month: NOV },
      });
    });
  });
});

describe("purging settled months", () => {
  test("seven days after settling, the month's details are deleted and a tombstone stays", async () => {
    await withService(async (service, db, time) => {
      okValue(await service.createExpense(ANNA, { ...sofa, split: "income" }));
      okValue(await service.importRows(ANNA, { paidBy: ANNA, rows: [row()] }));
      okValue(await service.setSalary(ANNA, NOV, 600000));
      okValue(await service.setSalary(BASILE, NOV, 400000));
      okValue(await service.setSalary(BASILE, OCT, 1));
      okValue(await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-12-01") }));
      const settled = okValue(
        await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)),
      );

      time.advance(SETTLEMENT_RETENTION_MS - 1);
      expect(okValue(await service.purgeDue(time.now))).toEqual({ months: [], salaryMonths: [] });
      time.advance(1);
      expect(okValue(await service.purgeDue(time.now))).toEqual({
        months: [NOV],
        salaryMonths: [OCT],
      });
      expect(okValue(await service.purgeDue(time.now))).toEqual({ months: [], salaryMonths: [] });

      const count = (sql: string) => db.$client.query(sql).get();
      expect(count("SELECT COUNT(*) AS n FROM expenses_items WHERE month = '2026-11'")).toEqual({
        n: 0,
      });
      expect(count("SELECT COUNT(*) AS n FROM expenses_salaries WHERE month = '2026-11'")).toEqual({
        n: 0,
      });
      expect(count("SELECT COUNT(*) AS n FROM expenses_items")).toEqual({ n: 1 });
      expect(count("SELECT COUNT(*) AS n FROM expenses_salaries")).toEqual({ n: 0 });
      expect(okValue(await service.knownFingerprints(ANNA, ANNA))).toEqual([]);

      const tombstone = {
        month: NOV,
        settledAt: START.getTime(),
        purgedAt: time.now.getTime(),
        total: settled.total,
        settlement: settled.balance,
      };
      const o = okValue(await service.overview(BASILE));
      expect(o.ledger.archived).toEqual([tombstone]);
      expect(o.ledger.months.map((m) => m.month)).toEqual([DEC]);

      const detail = okValue(await service.month(BASILE, NOV));
      expect(detail.summary.status).toEqual({
        kind: "archived",
        settledAt: tombstone.settledAt,
        purgedAt: tombstone.purgedAt,
        total: tombstone.total,
        settlement: tombstone.settlement,
      });
      expect(detail.expenses).toEqual([]);
      expect(detail.salaries).toEqual([]);
      expect(detail.lastSalary).toBeNull();
    });
  });

  test("untouched salaries of expense-less months up to the latest archived month are deleted", async () => {
    await withService(async (service, db, time) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.createExpense(ANNA, { ...sofa, date: parseDay("2026-10-03") }));
      okValue(await service.setSalary(ANNA, OCT, 1));
      okValue(await service.setSalary(ANNA, SEP, 2));
      okValue(await service.setSalary(BASILE, SEP, 3));
      okValue(await service.setSalary(ANNA, DEC, 4));
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      time.advance(SETTLEMENT_RETENTION_MS);
      expect(okValue(await service.purgeDue(time.now))).toEqual({
        months: [NOV],
        salaryMonths: [SEP],
      });
      const salaries = () =>
        db.$client.query("SELECT month FROM expenses_salaries ORDER BY month").all();
      expect(salaries()).toEqual([{ month: "2026-10" }, { month: "2026-12" }]);
      expect(okValue(await service.purgeDue(time.now))).toEqual({ months: [], salaryMonths: [] });
    });
  });

  test("a salary set recently for an expense-less earlier month survives until untouched for 7 days", async () => {
    await withService(async (service, db, time) => {
      const AUG = parseMonth("2026-08");
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      okValue(await service.setSalary(ANNA, AUG, 5));
      time.advance(SETTLEMENT_RETENTION_MS - 1);
      okValue(await service.setSalary(BASILE, AUG, 6));
      time.advance(1);
      expect(okValue(await service.purgeDue(time.now))).toEqual({
        months: [NOV],
        salaryMonths: [AUG],
      });
      const salaries = () =>
        db.$client.query("SELECT user_id, month FROM expenses_salaries ORDER BY month").all();
      expect(salaries()).toEqual([{ user_id: BASILE, month: "2026-08" }]);

      time.advance(SETTLEMENT_RETENTION_MS - 2);
      expect(okValue(await service.purgeDue(time.now))).toEqual({ months: [], salaryMonths: [] });
      expect(salaries()).toEqual([{ user_id: BASILE, month: "2026-08" }]);

      time.advance(1);
      expect(okValue(await service.purgeDue(time.now))).toEqual({
        months: [],
        salaryMonths: [AUG],
      });
      expect(salaries()).toEqual([]);
    });
  });

  test("with nothing archived, no salary is touched", async () => {
    await withService(async (service, db, time) => {
      okValue(await service.setSalary(ANNA, SEP, 2));
      time.advance(SETTLEMENT_RETENTION_MS);
      expect(okValue(await service.purgeDue(time.now))).toEqual({ months: [], salaryMonths: [] });
      expect(db.$client.query("SELECT COUNT(*) AS n FROM expenses_salaries").get()).toEqual({
        n: 1,
      });
    });
  });

  test("an archived month stays locked and cannot be reopened", async () => {
    await withService(async (service, _db, time) => {
      okValue(await service.createExpense(ANNA, sofa));
      okValue(await service.settleMonth(ANNA, NOV, await seenBalance(service, NOV)));
      time.advance(SETTLEMENT_RETENTION_MS);
      okValue(await service.purgeDue(time.now));
      expect(await service.createExpense(ANNA, sofa)).toEqual({
        kind: "err",
        error: { kind: "month_locked", months: [{ month: NOV, status: "archived" }] },
      });
      expect(await service.setSalary(ANNA, NOV, 1)).toEqual({
        kind: "err",
        error: { kind: "month_locked", months: [{ month: NOV, status: "archived" }] },
      });
      expect(errOf(await service.unsettleMonth(ANNA, NOV))).toEqual({
        kind: "month_archived",
        month: NOV,
      });
      expect(errOf(await service.settleMonth(ANNA, NOV, ANNA_OWES_HALF_SOFA))).toEqual({
        kind: "month_not_settleable",
        month: NOV,
        reason: "archived",
      });
    });
  });
});

describe("database constraints back the service", () => {
  const insert = (
    db: Db,
    amount: number,
    split: string,
    origin: string,
    fingerprint: string | null,
  ) =>
    db.$client
      .query(
        "INSERT INTO expenses_items (id, date, month, description, amount, paid_by_user_id, split, origin, fingerprint, created_at, updated_at) VALUES ('x', '2026-11-01', '2026-11', 'd', ?, 'u_basile', ?, ?, ?, 0, 0)",
      )
      .run(amount, split, origin, fingerprint);

  test("non-positive amounts, unknown splits and inconsistent origins are refused", async () => {
    await withService(async (_service, db) => {
      expect(() => insert(db, 0, "equal", "manual", null)).toThrow(/CHECK/);
      expect(() => insert(db, 1, "thirds", "manual", null)).toThrow(/CHECK/);
      expect(() => insert(db, 1, "equal", "import", null)).toThrow(/CHECK/);
      expect(() => insert(db, 1, "equal", "manual", "a")).toThrow(/CHECK/);
    });
  });

  test("a settlement row must be a real month with a coherent direction", async () => {
    await withService(async (_service, db) => {
      const insert = (month: string, from: string | null, to: string | null, amount: number) =>
        db.$client
          .query(
            "INSERT INTO expenses_settlements (month, settled_at, purge_at, from_user_id, to_user_id, amount, total) VALUES (?, 1, 2, ?, ?, ?, 0)",
          )
          .run(month, from, to, amount);
      expect(() => insert("2026-13", null, null, 0)).toThrow(/CHECK/);
      expect(() => insert("2026-1", null, null, 0)).toThrow(/CHECK/);
      expect(() => insert("2026-11-01", null, null, 0)).toThrow(/CHECK/);
      expect(() => insert("2026-11", "u_anna", null, 5)).toThrow(/CHECK/);
      expect(() => insert("2026-11", "u_anna", "u_anna", 5)).toThrow(/CHECK/);
      expect(() => insert("2026-11", "u_anna", "u_basile", 0)).toThrow(/CHECK/);
      expect(() => insert("2026-11", null, null, -1)).toThrow(/CHECK/);
      insert("2026-11", "u_anna", "u_basile", 5);
      insert("2026-10", null, null, 0);
      expect(() =>
        db.$client.run(
          "INSERT INTO expenses_settlements (month, settled_at, purge_at, amount, total) VALUES ('2026-09', 5, 5, 0, 0)",
        ),
      ).toThrow(/CHECK/);
      expect(() =>
        db.$client.run(
          "INSERT INTO expenses_settlements (month, settled_at, purge_at, purged_at, amount, total) VALUES ('2026-09', 5, 6, 4, 0, 0)",
        ),
      ).toThrow(/CHECK/);
    });
  });

  test("a partner with expenses cannot be deleted out from under the ledger", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(BASILE, sofa));
      expect(() => db.$client.run("DELETE FROM users WHERE id = 'u_basile'")).toThrow(
        /FOREIGN KEY/,
      );
    });
  });
});
