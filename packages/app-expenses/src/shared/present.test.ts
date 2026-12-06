import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import { parseDay, parseMonth } from "./calendar.ts";
import { computeLedger, type LedgerExpense } from "./ledger.ts";
import {
  balanceHeadline,
  defaultExpenseDay,
  diffExpense,
  loadProblem,
  monthsSentence,
  ratioPercent,
  salaryNudge,
  settleUpState,
  shareLine,
  splitHelp,
  waitingLabel,
} from "./present.ts";
import type { Household } from "./types.ts";

const A = parseUserId("u_a");
const B = parseUserId("u_b");
const OCT = parseMonth("2026-10");
const NOV = parseMonth("2026-11");

const household = (me = A): Household => ({
  currency: "CHF",
  me,
  partners: [
    { id: A, name: "Basile", initial: "B" },
    { id: B, name: "Anna", initial: "A" },
  ],
});

describe("balanceHeadline", () => {
  test("says who owes whom in words, from the viewer's side", () => {
    expect(balanceHeadline({ kind: "owes", from: B, to: A, amount: 500 }, household())).toEqual({
      kind: "owes",
      text: "Anna owes you",
      debtor: B,
      amount: 500,
    });
    expect(balanceHeadline({ kind: "owes", from: A, to: B, amount: 500 }, household())).toEqual({
      kind: "owes",
      text: "You owe Anna",
      debtor: A,
      amount: 500,
    });
    expect(balanceHeadline({ kind: "owes", from: A, to: B, amount: 500 }, household(B)).text).toBe(
      "Basile owes you",
    );
    expect(balanceHeadline({ kind: "even" }, household())).toEqual({
      kind: "even",
      text: "You're even",
    });
  });
});

describe("waitingLabel", () => {
  test("names whose salary is missing", () => {
    expect(waitingLabel({ kind: "missing", missing: [A] }, household())).toBe(
      "Waiting for your salary",
    );
    expect(waitingLabel({ kind: "missing", missing: [B] }, household())).toBe(
      "Waiting for Anna's salary",
    );
    expect(waitingLabel({ kind: "missing", missing: [A, B] }, household())).toBe(
      "Waiting for both salaries",
    );
    expect(waitingLabel({ kind: "no_income" }, household())).toBe("Both salaries are zero");
    expect(waitingLabel({ kind: "ready", salaries: [1, 1] }, household())).toBeNull();
  });
});

describe("shareLine", () => {
  const fmt = (n: number) => `#${n}`;
  const pairWeights = { kind: "ready", salaries: [6000, 4000] } as const;

  test("shows the non-payer's share: the money that moves", () => {
    const paidByMe: LedgerExpense = { amount: 1000, paidBy: A, split: "income", month: NOV };
    expect(shareLine(paidByMe, pairWeights, household(), fmt)).toBe("Anna's share #400");
    const paidByAnna: LedgerExpense = { amount: 1000, paidBy: B, split: "equal", month: NOV };
    expect(shareLine(paidByAnna, pairWeights, household(), fmt)).toBe("Your share #500");
  });

  test("pending while the month's salaries can't split it", () => {
    const e: LedgerExpense = { amount: 1000, paidBy: A, split: "income", month: NOV };
    expect(shareLine(e, { kind: "missing", missing: [B] }, household(), fmt)).toBe("Share pending");
    expect(shareLine(e, { kind: "no_income" }, household(), fmt)).toBe("Share pending");
  });

  test("an expense paid by someone outside the pair is not split", () => {
    const e: LedgerExpense = {
      amount: 1000,
      paidBy: parseUserId("u_gone"),
      split: "equal",
      month: NOV,
    };
    expect(shareLine(e, pairWeights, household(), fmt)).toBe("Not split");
  });
});

describe("ratioPercent", () => {
  test("whole percent from the viewer's side, adding up to 100", () => {
    expect(ratioPercent({ kind: "ready", salaries: [6000, 4000] }, household())).toEqual({
      mine: 60,
      theirs: 40,
    });
    expect(ratioPercent({ kind: "ready", salaries: [6000, 4000] }, household(B))).toEqual({
      mine: 40,
      theirs: 60,
    });
    expect(ratioPercent({ kind: "ready", salaries: [2, 1] }, household())).toEqual({
      mine: 67,
      theirs: 33,
    });
    expect(ratioPercent({ kind: "missing", missing: [A] }, household())).toBeNull();
  });
});

const pair = [A, B] as const;

describe("salaryNudge", () => {
  test("asks for my salary first, oldest month first, and lists the others", () => {
    const ledger = computeLedger(
      pair,
      [
        { amount: 100, paidBy: A, split: "income", month: OCT },
        { amount: 100, paidBy: A, split: "income", month: NOV },
      ],
      [{ userId: B, month: OCT, amount: 1 }],
      [],
    );
    expect(salaryNudge(ledger, household())).toEqual({
      kind: "mine",
      month: OCT,
      others: [NOV],
    });
  });

  test("waits on the partner when only their salary is missing", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 100, paidBy: A, split: "income", month: NOV }],
      [{ userId: A, month: NOV, amount: 1 }],
      [],
    );
    expect(salaryNudge(ledger, household())).toEqual({
      kind: "partner",
      month: NOV,
      partner: "Anna",
      others: [],
    });
  });

  test("nothing to nudge when every month is computable", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 100, paidBy: A, split: "equal", month: NOV }],
      [],
      [],
    );
    expect(salaryNudge(ledger, household())).toEqual({ kind: "none" });
  });
});

describe("settleUpState", () => {
  test("settles what is final and says what is still waiting", () => {
    const ledger = computeLedger(
      pair,
      [
        { amount: 1000, paidBy: A, split: "equal", month: OCT },
        { amount: 1000, paidBy: A, split: "income", month: NOV },
      ],
      [],
      [],
    );
    expect(settleUpState(ledger)).toEqual({
      kind: "ready",
      from: B,
      to: A,
      amount: 500,
      waiting: [NOV],
    });
    expect(settleUpState(computeLedger(pair, [], [], []))).toEqual({ kind: "even", waiting: [] });
  });
});

describe("defaultExpenseDay", () => {
  test("today in the current month, else the month's last day", () => {
    const today = parseDay("2026-11-14");
    expect(defaultExpenseDay(NOV, today)).toBe(today);
    expect(defaultExpenseDay(OCT, today)).toBe(parseDay("2026-10-31"));
    expect(defaultExpenseDay(parseMonth("2024-02"), today)).toBe(parseDay("2024-02-29"));
    expect(defaultExpenseDay(parseMonth("2027-01"), today)).toBe(parseDay("2027-01-01"));
  });
});

describe("monthsSentence", () => {
  test("names up to two months, then counts", () => {
    const name = (m: string) => m;
    expect(monthsSentence([NOV], name)).toBe("2026-11");
    expect(monthsSentence([OCT, NOV], name)).toBe("2026-10 and 2026-11");
    expect(monthsSentence([OCT, NOV, parseMonth("2026-12")], name)).toBe("3 months");
  });
});

describe("diffExpense", () => {
  const before = {
    date: parseDay("2026-11-03"),
    description: "Sofa",
    amount: 10000,
    paidBy: A,
    split: "equal",
  } as const;

  test("only the fields that changed; null when nothing did", () => {
    expect(diffExpense(before, { ...before })).toBeNull();
    expect(diffExpense(before, { ...before, amount: 9000, split: "income" })).toEqual({
      amount: 9000,
      split: "income",
    });
    expect(diffExpense(before, { ...before, date: parseDay("2026-10-31"), paidBy: B })).toEqual({
      date: parseDay("2026-10-31"),
      paidBy: B,
    });
  });
});

describe("splitHelp", () => {
  const fmt = (n: number) => `#${n}`;
  const ready = { kind: "ready", salaries: [6000, 4000] } as const;
  const base = { amount: 1000, paidBy: A, month: NOV, weights: ready } as const;

  test("50/50 names the non-payer's half", () => {
    expect(splitHelp({ ...base, split: "equal" }, household(), fmt)).toBe(
      "Each pays half. Anna's share: #500",
    );
    expect(splitHelp({ ...base, split: "equal", paidBy: B }, household(), fmt)).toBe(
      "Each pays half. Your share: #500",
    );
    expect(splitHelp({ ...base, split: "equal", amount: null }, household(), fmt)).toBe(
      "Each pays half.",
    );
  });

  test("by salary shows the month's ratio and the share, or says it's waiting", () => {
    expect(splitHelp({ ...base, split: "income" }, household(), fmt)).toBe(
      "Split by this month's salaries (60 / 40). Anna's share: #400",
    );
    expect(splitHelp({ ...base, split: "income", amount: null }, household(), fmt)).toBe(
      "Split by this month's salaries (60 / 40).",
    );
    expect(
      splitHelp(
        { ...base, split: "income", weights: { kind: "missing", missing: [B] } },
        household(),
        fmt,
      ),
    ).toBe("This month's salaries aren't in yet. The share is worked out once they are.");
    expect(splitHelp({ ...base, split: "income", weights: null }, household(), fmt)).toBe(
      "Split by that month's salaries, once both are in.",
    );
  });
});

describe("loadProblem", () => {
  test("household problems explain themselves and can't be retried away", () => {
    expect(loadProblem("household_changed")).toEqual({
      title: "Expenses are locked to the original pair",
      hint: "The household's members changed since the first expense. The server owner has to sort this out.",
      retry: false,
    });
    expect(loadProblem("currency_changed").retry).toBe(false);
    expect(loadProblem("not_a_pair").retry).toBe(false);
    expect(loadProblem("not_a_partner").retry).toBe(false);
  });

  test("anything else is treated as a connection problem", () => {
    expect(loadProblem("constructor").retry).toBe(true);
    expect(loadProblem(null)).toEqual({
      title: "Couldn't load expenses",
      hint: "Check your connection and try again.",
      retry: true,
    });
  });
});
