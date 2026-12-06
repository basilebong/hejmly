import { describe, expect, test } from "bun:test";
import type { Db } from "@hejmly/core/server";
import { users } from "@hejmly/core/server/schema";
import { withTestAuth } from "@hejmly/core/server/test";
import { parseUserId } from "@hejmly/core/shared";
import * as v from "valibot";
import {
  type CreateExpenseInput,
  FingerprintSchema,
  type ImportRow,
  parseDay,
  parseExpenseId,
  parseMonth,
  parseTransferId,
} from "../shared/index.ts";
import { createExpensesService, type ExpensesService } from "./service.ts";

const ANNA = parseUserId("u_anna");
const BASILE = parseUserId("u_basile");
const EVE = parseUserId("u_eve");
const MEMBERS = new Set(["anna@example.com", "basile@example.com"]);
const NOV = parseMonth("2026-11");
const OCT = parseMonth("2026-10");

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
  fn: (service: ExpensesService, db: Db) => Promise<void>,
  who: readonly ("anna" | "basile" | "eve")[] = ["anna", "basile", "eve"],
): Promise<void> => {
  await withTestAuth({}, async ({ db }) => {
    await seed(db, who);
    const service = createExpensesService(db, {
      isMember: (email) => email !== null && MEMBERS.has(email),
      currency: "CHF",
    });
    await fn(service, db);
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
      expect(again).toEqual({ created: 0, skipped: 1 });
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
      ).toEqual({ created: 2, skipped: 0 });
      expect(
        okValue(
          await service.importRows(BASILE, {
            paidBy: BASILE,
            rows: [row(), row({ fingerprint: fp("c") })],
          }),
        ),
      ).toEqual({ created: 1, skipped: 1 });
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

describe("transfers", () => {
  test("settling up evens the balance; removing the transfer restores it", async () => {
    await withService(async (service) => {
      okValue(await service.createExpense(BASILE, sofa));
      const t = okValue(
        await service.createTransfer(ANNA, {
          date: parseDay("2026-11-30"),
          from: ANNA,
          to: BASILE,
          amount: 60000,
        }),
      );
      expect(t).toMatchObject({ from: ANNA, to: BASILE, amount: 60000 });
      let o = okValue(await service.overview(BASILE));
      expect(o.ledger.balance).toEqual({ kind: "even" });
      expect(o.transfers.map((x) => x.id)).toEqual([t.id]);
      okValue(await service.removeTransfer(BASILE, t.id));
      o = okValue(await service.overview(BASILE));
      expect(o.ledger.balance).toEqual({ kind: "owes", from: ANNA, to: BASILE, amount: 60000 });
    });
  });

  test("both ends must be partners; unknown ids are reported", async () => {
    await withService(async (service) => {
      expect(
        await service.createTransfer(ANNA, {
          date: parseDay("2026-11-30"),
          from: EVE,
          to: BASILE,
          amount: 1,
        }),
      ).toEqual({ kind: "err", error: { kind: "partner_not_found", id: EVE } });
      const id = parseTransferId("nope");
      expect(await service.removeTransfer(ANNA, id)).toEqual({
        kind: "err",
        error: { kind: "transfer_not_found", id },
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

  test("a partner with expenses cannot be deleted out from under the ledger", async () => {
    await withService(async (service, db) => {
      okValue(await service.createExpense(BASILE, sofa));
      expect(() => db.$client.run("DELETE FROM users WHERE id = 'u_basile'")).toThrow(
        /FOREIGN KEY/,
      );
    });
  });
});
