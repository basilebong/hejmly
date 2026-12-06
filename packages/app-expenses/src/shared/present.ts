import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import { type Day, dayFromParts, type Month, monthOf } from "./calendar.ts";
import {
  type Balance,
  type Ledger,
  type LedgerExpense,
  type Pair,
  shareOf,
  type Weights,
} from "./ledger.ts";
import type { Household, Partner } from "./types.ts";

export const pairOf = (household: Household): Pair => [
  household.partners[0].id,
  household.partners[1].id,
];

export const partnerOf = (household: Household): Partner =>
  household.partners[0].id === household.me ? household.partners[1] : household.partners[0];

export const meOf = (household: Household): Partner =>
  household.partners[0].id === household.me ? household.partners[0] : household.partners[1];

const nameOf = (id: UserId, household: Household): string =>
  household.partners.find((p) => p.id === id)?.name ?? "Former member";

export type BalanceHeadline =
  | { kind: "even"; text: string }
  | { kind: "owes"; text: string; debtor: UserId; amount: number };

export const balanceHeadline = (balance: Balance, household: Household): BalanceHeadline =>
  match(balance)
    .with({ kind: "even" }, (): BalanceHeadline => ({ kind: "even", text: "You're even" }))
    .with(
      { kind: "owes" },
      (b): BalanceHeadline => ({
        kind: "owes",
        text:
          b.from === household.me
            ? `You owe ${nameOf(b.to, household)}`
            : `${nameOf(b.from, household)} owes you`,
        debtor: b.from,
        amount: b.amount,
      }),
    )
    .exhaustive();

export const waitingLabel = (weights: Weights, household: Household): string | null =>
  match(weights)
    .with({ kind: "ready" }, () => null)
    .with({ kind: "no_income" }, () => "Both salaries are zero")
    .with({ kind: "missing" }, ({ missing }) => {
      if (missing.length > 1) return "Waiting for both salaries";
      const [who] = missing;
      if (who === undefined) return null;
      return who === household.me
        ? "Waiting for your salary"
        : `Waiting for ${nameOf(who, household)}'s salary`;
    })
    .exhaustive();

export const shareLine = (
  expense: LedgerExpense,
  weights: Weights,
  household: Household,
  format: (minor: number) => string,
): string =>
  match(shareOf(expense, pairOf(household), weights))
    .with({ kind: "waiting" }, () => "Share pending")
    .with({ kind: "outside" }, () => "Not split")
    .with({ kind: "owed" }, (s) =>
      s.debtor === household.me
        ? `Your share ${format(s.amount)}`
        : `${nameOf(s.debtor, household)}'s share ${format(s.amount)}`,
    )
    .exhaustive();

export const ratioPercent = (
  weights: Weights,
  household: Household,
): { mine: number; theirs: number } | null => {
  if (weights.kind !== "ready") return null;
  const [first, second] = weights.salaries;
  const mineRaw = household.partners[0].id === household.me ? first : second;
  const mine = Math.round((mineRaw / (first + second)) * 100);
  return { mine, theirs: 100 - mine };
};

export type SalaryNudge =
  | { kind: "none" }
  | { kind: "mine"; month: Month; others: Month[] }
  | { kind: "partner"; month: Month; partner: string; others: Month[] };

const oldestFirst = (a: Month, b: Month): number => (a < b ? -1 : a > b ? 1 : 0);

export const salaryNudge = (ledger: Ledger, household: Household): SalaryNudge => {
  const missingBy = new Map<Month, readonly UserId[]>();
  for (const s of ledger.months) {
    if (s.waitingTotal > 0 && s.weights.kind === "missing") {
      missingBy.set(s.month, s.weights.missing);
    }
  }
  const waiting = [...missingBy.keys()].sort(oldestFirst);
  const mine = waiting.find((m) => missingBy.get(m)?.includes(household.me));
  if (mine !== undefined) {
    return { kind: "mine", month: mine, others: waiting.filter((m) => m !== mine) };
  }
  const [first, ...others] = waiting;
  if (first === undefined) return { kind: "none" };
  return { kind: "partner", month: first, partner: partnerOf(household).name, others };
};

export type SettleUpState =
  | { kind: "even"; waiting: Month[] }
  | { kind: "ready"; from: UserId; to: UserId; amount: number; waiting: Month[] };

export const settleUpState = (ledger: Ledger): SettleUpState =>
  match(ledger.balance)
    .with({ kind: "even" }, (): SettleUpState => ({ kind: "even", waiting: ledger.waitingMonths }))
    .with(
      { kind: "owes" },
      (b): SettleUpState => ({
        kind: "ready",
        from: b.from,
        to: b.to,
        amount: b.amount,
        waiting: ledger.waitingMonths,
      }),
    )
    .exhaustive();

const lastDayOf = (month: Month): Day => {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  for (let d = 31; d >= 28; d -= 1) {
    const day = dayFromParts(y, m, d);
    if (day !== null) return day;
  }
  throw new Error(`No last day for ${month}`);
};

export const defaultExpenseDay = (month: Month, today: Day): Day => {
  const current = monthOf(today);
  if (month === current) return today;
  if (month < current) return lastDayOf(month);
  const first = dayFromParts(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1);
  if (first === null) throw new Error(`No first day for ${month}`);
  return first;
};

export const monthsSentence = (months: readonly Month[], name: (m: Month) => string): string => {
  const [first, second] = months;
  if (first === undefined) return "";
  if (months.length === 1) return name(first);
  if (months.length === 2 && second !== undefined) return `${name(first)} and ${name(second)}`;
  return `${months.length} months`;
};
