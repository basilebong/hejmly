import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import { type Day, dayFromParts, type Month, monthOf } from "./calendar.ts";
import type { ExpensesError, LockedMonth } from "./errors.ts";
import {
  type ArchivedMonth,
  type Balance,
  type Ledger,
  type LedgerExpense,
  type MonthLock,
  type MonthStatus,
  type MonthSummary,
  monthSettleability,
  notSettleableBalance,
  type Pair,
  sameBalance,
  shareOf,
  type UnsettleableReason,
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
  | { kind: "nothing"; notEnded: Month[]; waiting: Month[] }
  | {
      kind: "ready";
      months: Month[];
      balance: Balance;
      partial: boolean;
      notEnded: Month[];
      waiting: Month[];
    };

export const settleUpState = (ledger: Ledger, currentMonth: Month): SettleUpState => {
  const blocked = (reason: "not_ended" | "waiting"): Month[] =>
    oldestFirstMonths(
      ledger.months
        .filter((s) => monthSettleability(s, currentMonth).kind === reason)
        .map((s) => s.month),
    );
  const notEnded = blocked("not_ended");
  const waiting = blocked("waiting");
  return ledger.settleable.months.length === 0
    ? { kind: "nothing", notEnded, waiting }
    : {
        kind: "ready",
        months: oldestFirstMonths(ledger.settleable.months),
        balance: ledger.settleable.balance,
        partial: notEnded.length + waiting.length > 0,
        notEnded,
        waiting,
      };
};

export const settleUpNotes = (
  state: { notEnded: readonly Month[]; waiting: readonly Month[] },
  name: (m: Month) => string,
): string[] => {
  const one = (months: readonly Month[]): boolean => months.length === 1;
  return [
    ...(state.notEnded.length === 0
      ? []
      : [
          `${monthsSentence(state.notEnded, name)} can be settled once ${one(state.notEnded) ? "it's" : "they're"} over.`,
        ]),
    ...(state.waiting.length === 0
      ? []
      : [`${monthsSentence(state.waiting, name)} can be settled once both salaries are in.`]),
  ];
};

export const BACKUPS_KEEP_THEM = "backups keep them up to 30 more days";

export const settleLockText = (
  months: readonly Month[],
  purgeAt: number,
  name: (m: Month) => string,
  date: (at: number) => string,
): string => {
  const list = monthsSentence(months, name);
  const joiner = months.length === 2 ? "," : "";
  const its = months.length === 1 ? "its" : "their";
  return `Settling locks ${list}${joiner} and deletes ${its} expenses and salaries on ${date(purgeAt)}; ${BACKUPS_KEEP_THEM}. You can undo it until then.`;
};

export const monthOutcomeText = (
  settlement: Balance,
  household: Household,
  format: (minor: number) => string,
): string =>
  match(settlement)
    .with({ kind: "even" }, () => "Even")
    .with({ kind: "owes" }, (b) =>
      b.from === household.me
        ? `You owed ${nameOf(b.to, household)} ${format(b.amount)} for this month`
        : `${nameOf(b.from, household)} owed you ${format(b.amount)} for this month`,
    )
    .exhaustive();

export const restText = (
  rest: Balance,
  household: Household,
  format: (minor: number) => string,
): string | null =>
  match(rest)
    .with({ kind: "even" }, () => null)
    .with({ kind: "owes" }, (b) =>
      b.from === household.me
        ? `In months you can't settle yet, you owe ${nameOf(b.to, household)} ${format(b.amount)}.`
        : `In months you can't settle yet, ${nameOf(b.from, household)} owes you ${format(b.amount)}.`,
    )
    .exhaustive();

export type BalanceSubline = { main: string; rest: string | null };

export const balanceSubline = (
  ledger: Ledger,
  settle: SettleUpState,
  household: Household,
  format: (minor: number) => string,
): BalanceSubline => {
  const even = ledger.balance.kind === "even";
  if (settle.kind === "nothing") {
    return { main: even ? "Nothing open to settle" : "In months you can't settle yet", rest: null };
  }
  return {
    main: even ? "Even across months not settled yet" : "Across months not settled yet",
    rest: restText(notSettleableBalance(ledger, pairOf(household)), household, format),
  };
};

export const monthRowOutcome = (
  summary: MonthSummary,
  household: Household,
  format: (minor: number) => string,
): string =>
  summary.status.kind === "open"
    ? [
        monthShareText(summary.balance, household, format),
        summary.waitingTotal > 0 ? waitingLabel(summary.weights, household) : null,
      ]
        .filter((p) => p !== null)
        .join(", ")
    : monthOutcomeText(summary.status.settlement, household, format);

export const monthStatusLabel = (
  status: MonthStatus,
  date: (at: number) => string,
): string | null =>
  match(status)
    .with({ kind: "open" }, () => null)
    .with({ kind: "settled" }, (s) => `Settled · details kept until ${date(s.purgeAt)}`)
    .with({ kind: "archived" }, () => "Settled · details deleted")
    .exhaustive();

export type MonthEntry =
  | { kind: "month"; month: Month; summary: MonthSummary }
  | { kind: "archived"; month: Month; archived: ArchivedMonth };

export const monthEntries = (ledger: Ledger): MonthEntry[] =>
  [
    ...ledger.months.map(
      (summary): MonthEntry => ({ kind: "month", month: summary.month, summary }),
    ),
    ...ledger.archived.map(
      (archived): MonthEntry => ({ kind: "archived", month: archived.month, archived }),
    ),
  ].sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));

export const lockedDateMessage = (lock: MonthLock, name: string): string =>
  match(lock)
    .with(
      "settled",
      () => `${name} is settled. Pick another date, or undo ${name}'s settlement first.`,
    )
    .with("archived", () => `${name} is settled and its details are deleted. Pick another date.`)
    .exhaustive();

export const notSettleableMessage = (
  month: Month,
  reason: UnsettleableReason,
  name: (m: Month) => string,
): string =>
  match(reason)
    .with("not_ended", () => `${name(month)} isn't over yet, so it can't be settled.`)
    .with("waiting", () => `${name(month)} can be settled once both salaries are in.`)
    .with("empty", () => `${name(month)} has no expenses to settle.`)
    .with("settled", "archived", () => `${name(month)} is already settled.`)
    .exhaustive();

export const importRefusedMessage = (
  months: readonly LockedMonth[],
  name: (m: Month) => string,
): string => {
  const list = monthsSentence(
    months.map((m) => m.month),
    name,
  );
  return months.length === 1
    ? `Nothing was imported: ${list} was settled meanwhile. Its rows are now greyed out.`
    : `Nothing was imported: ${list} were settled meanwhile. Their rows are now greyed out.`;
};

export const expensesErrorMessage = (
  error: ExpensesError,
  name: (m: Month) => string,
): string | null =>
  match(error)
    .with({ kind: "month_locked" }, ({ months }) => {
      const list = monthsSentence(
        months.map((m) => m.month),
        name,
      );
      const anyArchived = months.some((m) => m.status === "archived");
      if (months.length === 1) {
        return anyArchived
          ? `${list} is settled and its details are deleted. It can't be changed.`
          : `${list} is settled. Undo the settlement to change it.`;
      }
      return anyArchived
        ? `${list} are settled, so they can't be changed.`
        : `${list} are settled. Undo their settlements to change them.`;
    })
    .with({ kind: "month_not_settleable" }, ({ month, reason }) =>
      notSettleableMessage(month, reason, name),
    )
    .with({ kind: "nothing_to_settle" }, () => "There's nothing to settle right now.")
    .with({ kind: "settlement_stale" }, ({ expected, actual }) =>
      sameBalance(expected, actual)
        ? "The months ready to settle changed. Check them and try again."
        : "The balance changed. Check the new amount and try again.",
    )
    .with(
      { kind: "month_not_settled" },
      ({ month }) => `${name(month)} isn't settled, so there's nothing to undo.`,
    )
    .with(
      { kind: "month_archived" },
      ({ month }) =>
        `${name(month)}'s details are already deleted, so the settlement can't be undone.`,
    )
    .with(
      { kind: "not_a_pair" },
      { kind: "not_a_partner" },
      { kind: "household_changed" },
      { kind: "currency_changed" },
      { kind: "partner_not_found" },
      { kind: "expense_not_found" },
      { kind: "invalid_input" },
      () => null,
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

export const monthNamer =
  (currentMonth: Month, format: (month: Month, withYear: boolean) => string) =>
  (month: Month): string =>
    format(month, month.slice(0, 4) !== currentMonth.slice(0, 4));

export const oldestFirstMonths = (months: readonly Month[]): Month[] =>
  [...months].sort(oldestFirst);

export const monthsList = (months: readonly Month[], name: (m: Month) => string): string => {
  const names = oldestFirstMonths(months).map(name);
  const last = names.pop();
  if (last === undefined) return "";
  return names.length === 0 ? last : `${names.join(", ")} and ${last}`;
};

export const monthsSentence = (months: readonly Month[], name: (m: Month) => string): string =>
  months.length > 2 ? `${months.length} months` : monthsList(months, name);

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
