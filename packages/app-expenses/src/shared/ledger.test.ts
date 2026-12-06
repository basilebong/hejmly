import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import { parseMonth } from "./calendar.ts";
import {
  balanceWithTransfer,
  computeLedger,
  type LedgerExpense,
  type LedgerTransfer,
  type Pair,
  type SalaryEntry,
  shareOf,
  summarizeMonth,
  weightsFor,
} from "./ledger.ts";

const A = parseUserId("u_basile");
const B = parseUserId("u_anna");
const C = parseUserId("u_former");
const PAIR: Pair = [A, B];
const NOV = parseMonth("2026-11");
const OCT = parseMonth("2026-10");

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
    );
    expect(s.waitingTotal).toBe(50000);
    expect(s.balance).toEqual({ kind: "owes", from: B, to: A, amount: 10000 });
  });

  test("an empty month is even", () => {
    expect(summarizeMonth(NOV, PAIR, [], []).balance).toEqual({ kind: "even" });
  });
});

describe("computeLedger", () => {
  const transfer = (over: Partial<LedgerTransfer> = {}): LedgerTransfer => ({
    from: B,
    to: A,
    amount: 5000,
    ...over,
  });

  test("months come newest first and only months with expenses appear", () => {
    const l = computeLedger(
      PAIR,
      [expense({ month: OCT }), expense({ month: NOV }), expense({ month: OCT })],
      [],
      [],
    );
    expect(l.months.map((m) => m.month)).toEqual([NOV, OCT]);
    expect(l.months[1]?.total).toBe(20000);
  });

  test("transfers settle the balance", () => {
    const l = computeLedger(PAIR, [expense()], [], [transfer()]);
    expect(l.balance).toEqual({ kind: "even" });
  });

  test("overpaying flips the direction", () => {
    const l = computeLedger(PAIR, [expense()], [], [transfer({ amount: 7000 })]);
    expect(l.balance).toEqual({ kind: "owes", from: A, to: B, amount: 2000 });
  });

  test("transfers involving someone outside the pair are ignored and counted", () => {
    const l = computeLedger(PAIR, [expense()], [], [transfer({ from: C })]);
    expect(l.balance).toEqual({ kind: "owes", from: B, to: A, amount: 5000 });
    expect(l.ignoredTransfers).toBe(1);
  });

  test("lists months still waiting for salaries, newest first", () => {
    const l = computeLedger(
      PAIR,
      [
        expense({ month: OCT, split: "income" }),
        expense({ month: NOV, split: "income" }),
        expense({ month: NOV }),
      ],
      [salary(A, OCT, 1), salary(B, OCT, 1)],
      [],
    );
    expect(l.waitingMonths).toEqual([NOV]);
    expect(l.balance).toEqual({ kind: "owes", from: B, to: A, amount: 10000 });
  });
});

describe("balanceWithTransfer", () => {
  test("adding a transfer from the debtor reduces what they owe; removing restores it", () => {
    const owes = { kind: "owes", from: B, to: A, amount: 5000 } as const;
    const t = { from: B, to: A, amount: 2000 };
    expect(balanceWithTransfer(PAIR, owes, t, "add")).toEqual({ ...owes, amount: 3000 });
    expect(balanceWithTransfer(PAIR, { ...owes, amount: 3000 }, t, "remove")).toEqual(owes);
  });

  test("settling exactly evens out, overpaying flips", () => {
    const owes = { kind: "owes", from: B, to: A, amount: 5000 } as const;
    expect(balanceWithTransfer(PAIR, owes, { from: B, to: A, amount: 5000 }, "add")).toEqual({
      kind: "even",
    });
    expect(balanceWithTransfer(PAIR, owes, { from: B, to: A, amount: 6000 }, "add")).toEqual({
      kind: "owes",
      from: A,
      to: B,
      amount: 1000,
    });
  });

  test("a transfer outside the pair changes nothing", () => {
    expect(
      balanceWithTransfer(PAIR, { kind: "even" }, { from: C, to: A, amount: 1 }, "add"),
    ).toEqual({ kind: "even" });
  });
});
