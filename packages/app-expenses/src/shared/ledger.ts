import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import type { Month } from "./calendar.ts";

export const SPLITS = ["equal", "income"] as const;
export type Split = (typeof SPLITS)[number];

export type Pair = readonly [UserId, UserId];

export type LedgerExpense = { amount: number; paidBy: UserId; split: Split; month: Month };
export type SalaryEntry = { userId: UserId; month: Month; amount: number };
export type LedgerTransfer = { from: UserId; to: UserId; amount: number };

export type Weights =
  | { kind: "ready"; salaries: readonly [number, number] }
  | { kind: "missing"; missing: UserId[] }
  | { kind: "no_income" };

export type Share =
  | { kind: "owed"; debtor: UserId; creditor: UserId; amount: number }
  | { kind: "waiting" }
  | { kind: "outside" };

export type Balance = { kind: "even" } | { kind: "owes"; from: UserId; to: UserId; amount: number };

export type MonthSummary = {
  month: Month;
  total: number;
  equalTotal: number;
  incomeTotal: number;
  waitingTotal: number;
  outsideTotal: number;
  weights: Weights;
  balance: Balance;
};

export type Ledger = {
  balance: Balance;
  months: MonthSummary[];
  waitingMonths: Month[];
  ignoredTransfers: number;
};

export const otherPartner = (pair: Pair, id: UserId): UserId | null => {
  if (id === pair[0]) return pair[1];
  if (id === pair[1]) return pair[0];
  return null;
};

export const weightsFor = (month: Month, pair: Pair, salaries: readonly SalaryEntry[]): Weights => {
  const find = (id: UserId): number | undefined =>
    salaries.find((s) => s.month === month && s.userId === id)?.amount;
  const first = find(pair[0]);
  const second = find(pair[1]);
  if (first === undefined || second === undefined) {
    return {
      kind: "missing",
      missing: pair.filter((_, i) => (i === 0 ? first : second) === undefined),
    };
  }
  if (first + second === 0) return { kind: "no_income" };
  return { kind: "ready", salaries: [first, second] };
};

const flooredShare = (amount: number, part: number, whole: number): number =>
  Number((BigInt(amount) * BigInt(part)) / BigInt(whole));

export const shareOf = (expense: LedgerExpense, pair: Pair, weights: Weights): Share => {
  const debtor = otherPartner(pair, expense.paidBy);
  if (debtor === null) return { kind: "outside" };
  const owed = (amount: number): Share => ({
    kind: "owed",
    debtor,
    creditor: expense.paidBy,
    amount,
  });
  if (expense.split === "equal") return owed(Math.floor(expense.amount / 2));
  return match(weights)
    .with({ kind: "ready" }, ({ salaries }): Share => {
      const debtorSalary = debtor === pair[0] ? salaries[0] : salaries[1];
      return owed(flooredShare(expense.amount, debtorSalary, salaries[0] + salaries[1]));
    })
    .with({ kind: "missing" }, { kind: "no_income" }, (): Share => ({ kind: "waiting" }))
    .exhaustive();
};

const signedToward = (pair: Pair, share: { debtor: UserId; amount: number }): number =>
  share.debtor === pair[1] ? share.amount : -share.amount;

const balanceFrom = (pair: Pair, secondOwesFirst: number): Balance => {
  if (secondOwesFirst === 0) return { kind: "even" };
  return secondOwesFirst > 0
    ? { kind: "owes", from: pair[1], to: pair[0], amount: secondOwesFirst }
    : { kind: "owes", from: pair[0], to: pair[1], amount: -secondOwesFirst };
};

type MonthTally = { summary: Omit<MonthSummary, "balance">; net: number };

const tallyMonth = (
  month: Month,
  pair: Pair,
  expenses: readonly LedgerExpense[],
  salaries: readonly SalaryEntry[],
): MonthTally => {
  const weights = weightsFor(month, pair, salaries);
  const summary = {
    month,
    total: 0,
    equalTotal: 0,
    incomeTotal: 0,
    waitingTotal: 0,
    outsideTotal: 0,
    weights,
  };
  let net = 0;
  for (const e of expenses) {
    summary.total += e.amount;
    if (e.split === "equal") summary.equalTotal += e.amount;
    else summary.incomeTotal += e.amount;
    match(shareOf(e, pair, weights))
      .with({ kind: "owed" }, (s) => {
        net += signedToward(pair, s);
      })
      .with({ kind: "waiting" }, () => {
        summary.waitingTotal += e.amount;
      })
      .with({ kind: "outside" }, () => {
        summary.outsideTotal += e.amount;
      })
      .exhaustive();
  }
  return { summary, net };
};

export const summarizeMonth = (
  month: Month,
  pair: Pair,
  expenses: readonly LedgerExpense[],
  salaries: readonly SalaryEntry[],
): MonthSummary => {
  const { summary, net } = tallyMonth(
    month,
    pair,
    expenses.filter((e) => e.month === month),
    salaries,
  );
  return { ...summary, balance: balanceFrom(pair, net) };
};

export const computeLedger = (
  pair: Pair,
  expenses: readonly LedgerExpense[],
  salaries: readonly SalaryEntry[],
  transfers: readonly LedgerTransfer[],
): Ledger => {
  const byMonth = new Map<Month, LedgerExpense[]>();
  for (const e of expenses) {
    const list = byMonth.get(e.month);
    if (list === undefined) byMonth.set(e.month, [e]);
    else list.push(e);
  }
  const months = [...byMonth.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));

  let net = 0;
  const summaries: MonthSummary[] = [];
  for (const month of months) {
    const tally = tallyMonth(month, pair, byMonth.get(month) ?? [], salaries);
    net += tally.net;
    summaries.push({ ...tally.summary, balance: balanceFrom(pair, tally.net) });
  }

  let ignoredTransfers = 0;
  for (const t of transfers) {
    if (otherPartner(pair, t.from) !== t.to) {
      ignoredTransfers += 1;
      continue;
    }
    net -= signedToward(pair, { debtor: t.from, amount: t.amount });
  }

  return {
    balance: balanceFrom(pair, net),
    months: summaries,
    waitingMonths: summaries.filter((s) => s.waitingTotal > 0).map((s) => s.month),
    ignoredTransfers,
  };
};

const netOf = (pair: Pair, balance: Balance): number =>
  match(balance)
    .with({ kind: "even" }, () => 0)
    .with({ kind: "owes" }, (o) => signedToward(pair, { debtor: o.from, amount: o.amount }))
    .exhaustive();

export const balanceWithTransfer = (
  pair: Pair,
  balance: Balance,
  transfer: LedgerTransfer,
  change: "add" | "remove",
): Balance => {
  if (otherPartner(pair, transfer.from) !== transfer.to) return balance;
  const delta = signedToward(pair, { debtor: transfer.from, amount: transfer.amount });
  return balanceFrom(pair, netOf(pair, balance) + (change === "add" ? -delta : delta));
};
