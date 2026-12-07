import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import { parseMonth } from "./calendar.ts";
import {
  type ClosedMonth,
  computeLedger,
  deriveLedger,
  type LedgerExpense,
  ledgerLocks,
  type MonthStatus,
  type MonthSummary,
  monthLock,
  monthSettleability,
  monthUnsettleability,
  notSettleableBalance,
  type Pair,
  type SalaryEntry,
  SETTLEMENT_RETENTION_MS,
  sameBalance,
  sameSettleable,
  settledStatus,
  shareOf,
  summarizeMonth,
  weightsFor,
  withMonthStatus,
} from "./ledger.ts";

const A = parseUserId("u_basile");
const B = parseUserId("u_anna");
const C = parseUserId("u_former");
const PAIR: Pair = [A, B];
const DEC = parseMonth("2026-12");
const NOV = parseMonth("2026-11");
const OCT = parseMonth("2026-10");
const SEP = parseMonth("2026-09");
const OPEN: MonthStatus = { kind: "open" };

const salary = (userId: typeof A, month: typeof NOV, amount: number): SalaryEntry => ({
  userId,
  month,
  amount,
});

const expense = (over: Partial<LedgerExpense> = {}): LedgerExpense => ({
  amount: 10000,
  paidBy: A,
  split: "equal",
  month: NOV,
  ...over,
});

describe("weightsFor", () => {
  test("ready when both partners entered a salary for that month", () => {
    expect(weightsFor(NOV, PAIR, [salary(A, NOV, 600000), salary(B, NOV, 400000)])).toEqual({
      kind: "ready",
      salaries: [600000, 400000],
    });
  });

  test("ignores other months and lists who is missing, in pair order", () => {
    expect(weightsFor(NOV, PAIR, [salary(A, OCT, 1), salary(B, OCT, 1)])).toEqual({
      kind: "missing",
      missing: [A, B],
    });
    expect(weightsFor(NOV, PAIR, [salary(B, NOV, 1)])).toEqual({ kind: "missing", missing: [A] });
  });

  test("both salaries zero cannot be split by income", () => {
    expect(weightsFor(NOV, PAIR, [salary(A, NOV, 0), salary(B, NOV, 0)])).toEqual({
      kind: "no_income",
    });
  });

  test("one salary of zero is a valid month: the other partner carries it all", () => {
    expect(weightsFor(NOV, PAIR, [salary(A, NOV, 0), salary(B, NOV, 500000)])).toEqual({
      kind: "ready",
      salaries: [0, 500000],
    });
  });
});

describe("shareOf", () => {
  const ready = { kind: "ready", salaries: [600000, 400000] } as const;

  test("50/50: the other partner owes half", () => {
    expect(shareOf(expense({ amount: 10000 }), PAIR, ready)).toEqual({
      kind: "owed",
      debtor: B,
      creditor: A,
      amount: 5000,
    });
  });

  test("50/50 odd amount: the payer absorbs the odd cent", () => {
    expect(shareOf(expense({ amount: 10001, paidBy: B }), PAIR, ready)).toEqual({
      kind: "owed",
      debtor: A,
      creditor: B,
      amount: 5000,
    });
  });

  test("by salary: the other partner owes their income share", () => {
    expect(shareOf(expense({ split: "income" }), PAIR, ready)).toEqual({
      kind: "owed",
      debtor: B,
      creditor: A,
      amount: 4000,
    });
    expect(shareOf(expense({ split: "income", paidBy: B }), PAIR, ready)).toEqual({
      kind: "owed",
      debtor: A,
      creditor: B,
      amount: 6000,
    });
  });

  test("by salary rounds the debtor's share down: the payer absorbs sub-cent rounding", () => {
    const thirds = { kind: "ready", salaries: [100, 200] } as const;
    expect(shareOf(expense({ split: "income", amount: 100 }), PAIR, thirds)).toEqual({
      kind: "owed",
      debtor: B,
      creditor: A,
      amount: 66,
    });
  });

  test("by salary does not lose precision on large numbers", () => {
    const big = { kind: "ready", salaries: [9_999_999_999, 9_999_999_998] } as const;
    const r = shareOf(expense({ split: "income", amount: 9_999_999_999 }), PAIR, big);
    expect(r).toEqual({ kind: "owed", debtor: B, creditor: A, amount: 4_999_999_999 });
  });

  test("by salary waits while salaries are missing or both zero; 50/50 never waits", () => {
    expect(shareOf(expense({ split: "income" }), PAIR, { kind: "missing", missing: [A] })).toEqual({
      kind: "waiting",
    });
    expect(shareOf(expense({ split: "income" }), PAIR, { kind: "no_income" })).toEqual({
      kind: "waiting",
    });
    expect(shareOf(expense(), PAIR, { kind: "no_income" }).kind).toBe("owed");
  });

  test("an expense paid by someone outside the pair is reported, never guessed", () => {
    expect(shareOf(expense({ paidBy: C }), PAIR, ready)).toEqual({ kind: "outside" });
  });
});

describe("summarizeMonth", () => {
  test("totals per list and the month's net balance", () => {
    const s = summarizeMonth(
      NOV,
      PAIR,
      [
        expense({ amount: 20000, split: "equal", paidBy: A }),
        expense({ amount: 150000, split: "income", paidBy: B }),
        expense({ amount: 10000, split: "income", paidBy: A }),
      ],
      [salary(A, NOV, 600000), salary(B, NOV, 400000)],
      OPEN,
    );
    expect(s.total).toBe(180000);
    expect(s.equalTotal).toBe(20000);
    expect(s.incomeTotal).toBe(160000);
    expect(s.waitingTotal).toBe(0);
    expect(s.outsideTotal).toBe(0);
    expect(s.weights).toEqual({ kind: "ready", salaries: [600000, 400000] });
    // B owes A 10000 + 4000; A owes B 90000 → A owes B 76000
    expect(s.balance).toEqual({ kind: "owes", from: A, to: B, amount: 76000 });
  });

  test("by-salary expenses wait without salaries; 50/50 still counts", () => {
    const s = summarizeMonth(
      NOV,
      PAIR,
      [expense({ amount: 20000 }), expense({ amount: 50000, split: "income" })],
      [salary(A, NOV, 1)],
      OPEN,
    );
    expect(s.waitingTotal).toBe(50000);
    expect(s.balance).toEqual({ kind: "owes", from: B, to: A, amount: 10000 });
  });

  test("an empty month is even", () => {
    expect(summarizeMonth(NOV, PAIR, [], [], OPEN).balance).toEqual({ kind: "even" });
  });

  test("carries the month's status", () => {
    const settled: MonthStatus = {
      kind: "settled",
      settledAt: 1,
      purgeAt: 2,
      settlement: { kind: "even" },
    };
    expect(summarizeMonth(NOV, PAIR, [], [], settled).status).toEqual(settled);
  });
});

const settledOn = (month: typeof NOV, settlement: ClosedMonth["status"]["settlement"]) =>
  ({
    month,
    status: { kind: "settled", settledAt: 10, purgeAt: 10 + SETTLEMENT_RETENTION_MS, settlement },
  }) satisfies ClosedMonth;

const archivedOn = (month: typeof NOV, total: number): ClosedMonth => ({
  month,
  status: {
    kind: "archived",
    settledAt: 10,
    purgedAt: 20,
    total,
    settlement: { kind: "owes", from: B, to: A, amount: total / 2 },
  },
});

describe("computeLedger", () => {
  test("months come newest first and only months with expenses appear", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: OCT }), expense({ month: NOV }), expense({ month: OCT })],
      [],
      [],
      DEC,
    );
    expect(l.months.map((m) => m.month)).toEqual([NOV, OCT]);
    expect(l.months[1]?.total).toBe(20000);
    expect(l.months.map((m) => m.status)).toEqual([OPEN, OPEN]);
  });

  test("the balance sums open months; a settled month is paid and stays out of it", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: OCT }), expense({ month: NOV, amount: 4000 })],
      [],
      [settledOn(OCT, { kind: "owes", from: B, to: A, amount: 5000 })],
      DEC,
    );
    expect(l.balance).toEqual({ kind: "owes", from: B, to: A, amount: 2000 });
    expect(l.months.map((m) => m.status.kind)).toEqual(["open", "settled"]);
    expect(l.months[1]?.balance).toEqual({ kind: "owes", from: B, to: A, amount: 5000 });
  });

  test("months in either direction net against each other", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: OCT, amount: 3000 }), expense({ month: NOV, paidBy: B, amount: 10000 })],
      [],
      [],
      DEC,
    );
    expect(l.balance).toEqual({ kind: "owes", from: A, to: B, amount: 3500 });
  });

  test("lists open months still waiting for salaries, newest first", () => {
    const l = computeLedger(
      PAIR,
      [
        expense({ month: OCT, split: "income" }),
        expense({ month: NOV, split: "income" }),
        expense({ month: NOV }),
      ],
      [salary(A, OCT, 1), salary(B, OCT, 1)],
      [],
      DEC,
    );
    expect(l.waitingMonths).toEqual([NOV]);
    expect(l.balance).toEqual({ kind: "owes", from: B, to: A, amount: 10000 });
  });

  test("ended open months without waiting costs are settleable, with their summed balance", () => {
    const l = computeLedger(
      PAIR,
      [
        expense({ month: SEP, amount: 2000 }),
        expense({ month: OCT, amount: 6000 }),
        expense({ month: NOV, split: "income" }),
        expense({ month: DEC, amount: 100000 }),
      ],
      [],
      [],
      DEC,
    );
    expect(l.settleable).toEqual({
      months: [OCT, SEP],
      balance: { kind: "owes", from: B, to: A, amount: 4000 },
    });
  });

  test("the current month and later months are never settleable", () => {
    const l = computeLedger(PAIR, [expense({ month: NOV }), expense({ month: DEC })], [], [], NOV);
    expect(l.settleable).toEqual({ months: [], balance: { kind: "even" } });
  });

  test("an even month is settleable with nothing to pay", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: OCT, paidBy: A }), expense({ month: OCT, paidBy: B })],
      [],
      [],
      NOV,
    );
    expect(l.settleable).toEqual({ months: [OCT], balance: { kind: "even" } });
  });

  test("settled months are not settleable again", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: OCT })],
      [],
      [settledOn(OCT, { kind: "owes", from: B, to: A, amount: 5000 })],
      NOV,
    );
    expect(l.settleable).toEqual({ months: [], balance: { kind: "even" } });
    expect(l.balance).toEqual({ kind: "even" });
  });

  test("archived months are tombstones, newest first, and never in the months list", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: NOV })],
      [],
      [archivedOn(SEP, 3000), settledOn(NOV, { kind: "even" }), archivedOn(OCT, 1000)],
      DEC,
    );
    expect(l.months.map((m) => m.month)).toEqual([NOV]);
    expect(l.archived).toEqual([
      {
        month: OCT,
        settledAt: 10,
        purgedAt: 20,
        total: 1000,
        settlement: { kind: "owes", from: B, to: A, amount: 500 },
      },
      {
        month: SEP,
        settledAt: 10,
        purgedAt: 20,
        total: 3000,
        settlement: { kind: "owes", from: B, to: A, amount: 1500 },
      },
    ]);
  });
});

describe("monthSettleability", () => {
  const summary = (over: Partial<MonthSummary> = {}): MonthSummary => ({
    ...summarizeMonth(OCT, PAIR, [expense({ month: OCT })], [], OPEN),
    ...over,
  });

  test("an ended open month with final costs can be settled for its balance", () => {
    expect(monthSettleability(summary(), NOV)).toEqual({
      kind: "settleable",
      balance: { kind: "owes", from: B, to: A, amount: 5000 },
    });
  });

  test("says why a month cannot be settled", () => {
    expect(monthSettleability(summary(), OCT)).toEqual({ kind: "not_ended" });
    expect(monthSettleability(summary({ total: 0, equalTotal: 0 }), NOV)).toEqual({
      kind: "empty",
    });
    expect(monthSettleability(summary({ waitingTotal: 1 }), NOV)).toEqual({ kind: "waiting" });
    expect(
      monthSettleability(summary({ status: settledOn(OCT, { kind: "even" }).status }), NOV),
    ).toEqual({ kind: "settled" });
    expect(monthSettleability(summary({ status: archivedOn(OCT, 1).status }), NOV)).toEqual({
      kind: "archived",
    });
  });
});

describe("monthUnsettleability", () => {
  test("a settled month can be reopened until its details are due for deletion", () => {
    const { status } = settledOn(OCT, { kind: "even" });
    expect(monthUnsettleability(status, new Date(10))).toEqual({ kind: "unsettleable" });
    expect(monthUnsettleability(status, new Date(9 + SETTLEMENT_RETENTION_MS))).toEqual({
      kind: "unsettleable",
    });
    expect(monthUnsettleability(status, new Date(10 + SETTLEMENT_RETENTION_MS))).toEqual({
      kind: "archived",
    });
    expect(monthUnsettleability(archivedOn(OCT, 1).status, new Date(0))).toEqual({
      kind: "archived",
    });
    expect(monthUnsettleability(OPEN, new Date(0))).toEqual({ kind: "open" });
  });
});

describe("monthLock", () => {
  test("only open months accept changes", () => {
    expect(monthLock(OPEN)).toBeNull();
    expect(monthLock(settledOn(OCT, { kind: "even" }).status)).toBe("settled");
    expect(monthLock(archivedOn(OCT, 1).status)).toBe("archived");
  });
});

describe("sameBalance", () => {
  test("compares direction and amount", () => {
    const owes = { kind: "owes", from: B, to: A, amount: 5 } as const;
    expect(sameBalance({ kind: "even" }, { kind: "even" })).toBe(true);
    expect(sameBalance(owes, { ...owes })).toBe(true);
    expect(sameBalance(owes, { ...owes, amount: 6 })).toBe(false);
    expect(sameBalance(owes, { ...owes, from: A, to: B })).toBe(false);
    expect(sameBalance(owes, { kind: "even" })).toBe(false);
  });
});

describe("sameSettleable", () => {
  test("the same months in any order, with the same balance", () => {
    const even = { kind: "even" } as const;
    const owed = { kind: "owes", from: B, to: A, amount: 5 } as const;
    expect(
      sameSettleable({ months: [OCT, NOV], balance: even }, { months: [NOV, OCT], balance: even }),
    ).toBe(true);
    expect(
      sameSettleable({ months: [NOV], balance: even }, { months: [NOV, OCT], balance: even }),
    ).toBe(false);
    expect(
      sameSettleable({ months: [NOV, OCT], balance: owed }, { months: [NOV, OCT], balance: even }),
    ).toBe(false);
  });
});

describe("notSettleableBalance", () => {
  test("is what the open balance holds beyond the settleable months, in either direction", () => {
    const ledger = computeLedger(
      PAIR,
      [
        { amount: 1000, paidBy: A, split: "equal", month: OCT },
        { amount: 300, paidBy: B, split: "equal", month: DEC },
      ],
      [],
      [],
      DEC,
    );
    expect(ledger.balance).toEqual({ kind: "owes", from: B, to: A, amount: 350 });
    expect(ledger.settleable.balance).toEqual({ kind: "owes", from: B, to: A, amount: 500 });
    expect(notSettleableBalance(ledger, PAIR)).toEqual({
      kind: "owes",
      from: A,
      to: B,
      amount: 150,
    });
    const onlyOctober = computeLedger(
      PAIR,
      [{ amount: 1000, paidBy: A, split: "equal", month: OCT }],
      [],
      [],
      DEC,
    );
    expect(notSettleableBalance(onlyOctober, PAIR)).toEqual({ kind: "even" });
  });
});

describe("settledStatus", () => {
  test("keeps the details for the retention period from the moment of settling", () => {
    const owes = { kind: "owes", from: B, to: A, amount: 5 } as const;
    expect(settledStatus(owes, 1000)).toEqual({
      kind: "settled",
      settledAt: 1000,
      purgeAt: 1000 + SETTLEMENT_RETENTION_MS,
      settlement: owes,
    });
  });
});

describe("deriveLedger", () => {
  const expenses = [
    expense({ month: SEP, amount: 2000 }),
    expense({ month: OCT, amount: 6000 }),
    expense({ month: NOV, split: "income" }),
    expense({ month: DEC, paidBy: B, amount: 100000 }),
  ];

  test("gives back exactly what computeLedger derives from the same month summaries", () => {
    const closed = [settledOn(SEP, { kind: "owes", from: B, to: A, amount: 1000 })];
    const full = computeLedger(
      PAIR,
      expenses,
      [],
      [...closed, archivedOn(parseMonth("2026-08"), 40)],
      DEC,
    );
    expect(deriveLedger(PAIR, full.months, full.archived, DEC)).toEqual(full);
  });

  test("an empty ledger is even with nothing to settle", () => {
    expect(deriveLedger(PAIR, [], [], DEC)).toEqual({
      balance: { kind: "even" },
      months: [],
      waitingMonths: [],
      settleable: { months: [], balance: { kind: "even" } },
      archived: [],
    });
  });
});

describe("withMonthStatus", () => {
  const ledger = () =>
    computeLedger(
      PAIR,
      [
        expense({ month: SEP, amount: 2000 }),
        expense({ month: OCT, amount: 6000 }),
        expense({ month: DEC, paidBy: B, amount: 100000 }),
      ],
      [],
      [],
      DEC,
    );

  test("settling a month takes it out of the balance and out of what can be settled", () => {
    const status = settledStatus({ kind: "owes", from: B, to: A, amount: 3000 }, 50);
    const next = withMonthStatus(ledger(), PAIR, OCT, status, DEC);
    expect(next.months.find((m) => m.month === OCT)?.status).toEqual(status);
    expect(next.balance).toEqual({ kind: "owes", from: A, to: B, amount: 49000 });
    expect(next.settleable).toEqual({
      months: [SEP],
      balance: { kind: "owes", from: B, to: A, amount: 1000 },
    });
  });

  test("reopening a settled month puts it back, the same as recomputing from scratch", () => {
    const settled = withMonthStatus(ledger(), PAIR, OCT, settledStatus({ kind: "even" }, 1), DEC);
    expect(withMonthStatus(settled, PAIR, OCT, OPEN, DEC)).toEqual(ledger());
  });

  test("a month the ledger doesn't list is left alone", () => {
    expect(withMonthStatus(ledger(), PAIR, NOV, settledStatus({ kind: "even" }, 1), DEC)).toEqual(
      ledger(),
    );
  });
});

describe("ledgerLocks", () => {
  test("lists settled and archived months; open months accept changes", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: NOV }), expense({ month: OCT })],
      [],
      [settledOn(OCT, { kind: "even" }), archivedOn(SEP, 1000)],
      DEC,
    );
    expect([...ledgerLocks(l)]).toEqual([
      [OCT, "settled"],
      [SEP, "archived"],
    ]);
  });
});
