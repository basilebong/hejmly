import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import { type Day, dayFromParts, type Month, monthOf } from "./calendar.ts";
import {
  type Balance,
  balanceWithTransfer,
  type Ledger,
  type LedgerExpense,
  type LedgerTransfer,
  type Pair,
  shareOf,
  type Weights,
} from "./ledger.ts";
import type { Household, Partner } from "./types.ts";
import type { CreateExpenseInput, UpdateExpenseInput } from "./validation.ts";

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

export const afterRemovingTransfer = (
  transfer: LedgerTransfer,
  balance: Balance,
  household: Household,
  format: (minor: number) => string,
): string => {
  const after = balanceWithTransfer(pairOf(household), balance, transfer, "remove");
  const headline = balanceHeadline(after, household);
  return headline.kind === "even"
    ? "Afterwards you're even."
    : `Afterwards: ${headline.text} ${format(headline.amount)}.`;
};

export const monthShareText = (
  balance: Balance,
  household: Household,
  format: (minor: number) => string,
): string =>
  match(balance)
    .with({ kind: "even" }, () => "Each paid their share")
    .with({ kind: "owes" }, (b) =>
      b.from === household.me
        ? `${nameOf(b.to, household)} covered ${format(b.amount)} of your share`
        : `You covered ${format(b.amount)} of ${nameOf(b.from, household)}'s share`,
    )
    .exhaustive();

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

export const diffExpense = (
  before: CreateExpenseInput,
  after: CreateExpenseInput,
): UpdateExpenseInput | null => {
  const patch: UpdateExpenseInput = {
    ...(after.date !== before.date ? { date: after.date } : {}),
    ...(after.description !== before.description ? { description: after.description } : {}),
    ...(after.amount !== before.amount ? { amount: after.amount } : {}),
    ...(after.paidBy !== before.paidBy ? { paidBy: after.paidBy } : {}),
    ...(after.split !== before.split ? { split: after.split } : {}),
  };
  return Object.keys(patch).length === 0 ? null : patch;
};

export type SplitHelpInput = {
  amount: number | null;
  paidBy: UserId | null;
  split: "equal" | "income";
  month: Month | null;
  weights: Weights | null;
};

export const splitHelp = (
  input: SplitHelpInput,
  household: Household,
  format: (minor: number) => string,
): string => {
  const shareText = (debtor: UserId, amount: number) =>
    debtor === household.me
      ? `Your share: ${format(amount)}`
      : `${nameOf(debtor, household)}'s share: ${format(amount)}`;
  const owed = (weights: Weights): string | null => {
    if (input.amount === null || input.paidBy === null || input.month === null) return null;
    const share = shareOf(
      { amount: input.amount, paidBy: input.paidBy, split: input.split, month: input.month },
      pairOf(household),
      weights,
    );
    return share.kind === "owed" ? shareText(share.debtor, share.amount) : null;
  };
  if (input.split === "equal") {
    const share = owed({ kind: "no_income" });
    return share === null ? "Each pays half." : `Each pays half. ${share}`;
  }
  if (input.weights === null) return "Split by that month's salaries, once both are in.";
  if (input.weights.kind !== "ready") {
    return "This month's salaries aren't in yet. The share is worked out once they are.";
  }
  const ratio = ratioPercent(input.weights, household);
  const head = `Split by this month's salaries${ratio === null ? "" : ` (${ratio.mine} / ${ratio.theirs})`}.`;
  const share = owed(input.weights);
  return share === null ? head : `${head} ${share}`;
};

export type LoadProblem = { title: string; hint: string; retry: boolean };

const HOUSEHOLD_PROBLEMS: Readonly<Record<string, LoadProblem>> = {
  household_changed: {
    title: "Expenses are locked to the original pair",
    hint: "The household's members changed since the first expense. The server owner has to sort this out.",
    retry: false,
  },
  currency_changed: {
    title: "The currency setting changed",
    hint: "Expenses were recorded in another currency. The server owner has to set it back.",
    retry: false,
  },
  not_a_pair: {
    title: "Expenses are for two people",
    hint: "They work once exactly two household members have signed in.",
    retry: false,
  },
  not_a_partner: {
    title: "These expenses aren't shared with you",
    hint: "Only the two partners who share them can see them.",
    retry: false,
  },
};

const CONNECTION_PROBLEM: LoadProblem = {
  title: "Couldn't load expenses",
  hint: "Check your connection and try again.",
  retry: true,
};

export const loadProblem = (kind: string | null): LoadProblem =>
  kind !== null && Object.hasOwn(HOUSEHOLD_PROBLEMS, kind)
    ? (HOUSEHOLD_PROBLEMS[kind] ?? CONNECTION_PROBLEM)
    : CONNECTION_PROBLEM;
