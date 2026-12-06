import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import type { Month } from "./calendar.ts";

export const SPLITS = ["equal", "income"] as const;
export type Split = (typeof SPLITS)[number];

export type Pair = readonly [UserId, UserId];

export type LedgerExpense = { amount: number; paidBy: UserId; split: Split; month: Month };
export type SalaryEntry = { userId: UserId; month: Month; amount: number };

export type Weights =
  | { kind: "ready"; salaries: readonly [number, number] }
  | { kind: "missing"; missing: UserId[] }
  | { kind: "no_income" };

export type Share =
  | { kind: "owed"; debtor: UserId; creditor: UserId; amount: number }
  | { kind: "waiting" }
  | { kind: "outside" };

export type Balance = { kind: "even" } | { kind: "owes"; from: UserId; to: UserId; amount: number };

export const SETTLEMENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type SettledStatus = {
  kind: "settled";
  settledAt: number;
  purgeAt: number;
  settlement: Balance;
};

export type ArchivedStatus = {
  kind: "archived";
  settledAt: number;
  purgedAt: number;
  total: number;
  settlement: Balance;
};

export type MonthStatus = { kind: "open" } | SettledStatus | ArchivedStatus;

export type ClosedMonth = { month: Month; status: SettledStatus | ArchivedStatus };

export type ArchivedMonth = {
  month: Month;
  settledAt: number;
  purgedAt: number;
  total: number;
  settlement: Balance;
};

export type MonthLock = "settled" | "archived";

export type MonthSummary = {
  month: Month;
  total: number;
  equalTotal: number;
  incomeTotal: number;
  waitingTotal: number;
  outsideTotal: number;
  weights: Weights;
  balance: Balance;
  status: MonthStatus;
};

export type Settleable = { months: Month[]; balance: Balance };

export type Ledger = {
  balance: Balance;
  months: MonthSummary[];
  waitingMonths: Month[];
  settleable: Settleable;
  archived: ArchivedMonth[];
};

export type Settleability =
  | { kind: "settleable"; balance: Balance }
  | { kind: "not_ended" }
  | { kind: "empty" }
  | { kind: "waiting" }
  | { kind: "settled" }
  | { kind: "archived" };

export type UnsettleableReason = Exclude<Settleability["kind"], "settleable">;

export type Unsettleability = { kind: "unsettleable" } | { kind: "open" } | { kind: "archived" };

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

type MonthTally = { summary: Omit<MonthSummary, "balance" | "status">; net: number };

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
  status: MonthStatus,
): MonthSummary => {
  const { summary, net } = tallyMonth(
    month,
    pair,
    expenses.filter((e) => e.month === month),
    salaries,
  );
  return { ...summary, balance: balanceFrom(pair, net), status };
};

export const sameBalance = (a: Balance, b: Balance): boolean =>
  match([a, b] as const)
    .with([{ kind: "even" }, { kind: "even" }], () => true)
    .with(
      [{ kind: "owes" }, { kind: "owes" }],
      ([x, y]) => x.from === y.from && x.to === y.to && x.amount === y.amount,
    )
    .otherwise(() => false);

export const statusOf = (closed: readonly ClosedMonth[], month: Month): MonthStatus =>
  closed.find((c) => c.month === month)?.status ?? { kind: "open" };

export const monthLock = (status: MonthStatus): MonthLock | null =>
  match(status)
    .with({ kind: "open" }, () => null)
    .with({ kind: "settled" }, (): MonthLock => "settled")
    .with({ kind: "archived" }, (): MonthLock => "archived")
    .exhaustive();

export const monthSettleability = (summary: MonthSummary, currentMonth: Month): Settleability =>
  match(summary.status)
    .with({ kind: "settled" }, (): Settleability => ({ kind: "settled" }))
    .with({ kind: "archived" }, (): Settleability => ({ kind: "archived" }))
    .with({ kind: "open" }, (): Settleability => {
      if (summary.month >= currentMonth) return { kind: "not_ended" };
      if (summary.total === 0) return { kind: "empty" };
      if (summary.waitingTotal > 0) return { kind: "waiting" };
      return { kind: "settleable", balance: summary.balance };
    })
    .exhaustive();

export const monthUnsettleability = (status: MonthStatus, now: Date): Unsettleability =>
  match(status)
    .with({ kind: "open" }, (): Unsettleability => ({ kind: "open" }))
    .with({ kind: "archived" }, (): Unsettleability => ({ kind: "archived" }))
    .with(
      { kind: "settled" },
      (s): Unsettleability =>
        now.getTime() < s.purgeAt ? { kind: "unsettleable" } : { kind: "archived" },
    )
    .exhaustive();

const newestFirst = (a: Month, b: Month): number => (a < b ? 1 : a > b ? -1 : 0);

export const computeLedger = (
  pair: Pair,
  expenses: readonly LedgerExpense[],
  salaries: readonly SalaryEntry[],
  closed: readonly ClosedMonth[],
  currentMonth: Month,
): Ledger => {
  const byMonth = new Map<Month, LedgerExpense[]>();
  for (const e of expenses) {
    const list = byMonth.get(e.month);
    if (list === undefined) byMonth.set(e.month, [e]);
    else list.push(e);
  }
  const months = [...byMonth.keys()].sort(newestFirst);

  let net = 0;
  let settleableNet = 0;
  const summaries: MonthSummary[] = [];
  const settleableMonths: Month[] = [];
  for (const month of months) {
    const tally = tallyMonth(month, pair, byMonth.get(month) ?? [], salaries);
    const summary: MonthSummary = {
      ...tally.summary,
      balance: balanceFrom(pair, tally.net),
      status: statusOf(closed, month),
    };
    summaries.push(summary);
    if (summary.status.kind === "open") net += tally.net;
    if (monthSettleability(summary, currentMonth).kind === "settleable") {
      settleableNet += tally.net;
      settleableMonths.push(month);
    }
  }

  const archived = closed
    .flatMap((c): ArchivedMonth[] =>
      c.status.kind === "archived"
        ? [
            {
              month: c.month,
              settledAt: c.status.settledAt,
              purgedAt: c.status.purgedAt,
              total: c.status.total,
              settlement: c.status.settlement,
            },
          ]
        : [],
    )
    .sort((a, b) => newestFirst(a.month, b.month));

  return {
    balance: balanceFrom(pair, net),
    months: summaries,
    waitingMonths: summaries
      .filter((s) => s.status.kind === "open" && s.waitingTotal > 0)
      .map((s) => s.month),
    settleable: { months: settleableMonths, balance: balanceFrom(pair, settleableNet) },
    archived,
  };
};
