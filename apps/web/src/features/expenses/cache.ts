import {
  type Balance,
  type CreateExpenseInput,
  type Expense,
  type ExpenseId,
  type ExpensesOverview,
  expensesErrorMessage,
  type ImportInput,
  type ImportOutcome,
  importRefusedMessage,
  ledgerLocks,
  type Month,
  type MonthDetail,
  type MonthLock,
  type MonthStatus,
  type MonthSummary,
  monthLock,
  monthNamer,
  monthOf,
  monthsSentence,
  type Pair,
  pendingExpenseId,
  type Salary,
  type SettledStatus,
  settledStatus,
  summarizeMonth,
  type UpdateExpenseInput,
  withMonthStatus,
} from "@hejmly/app-expenses/shared";
import { monthName } from "@hejmly/app-expenses/ui";
import {
  mutationOptions,
  type QueryClient,
  type QueryKey,
  queryOptions,
} from "@tanstack/react-query";

import { ExpensesApiError } from "@/lib/expenses-api";
import { EXPENSES_KEY, monthKey, OVERVIEW_KEY } from "./keys.ts";

export type ExpensesApi = {
  fetchOverview: () => Promise<ExpensesOverview>;
  fetchMonth: (month: Month) => Promise<MonthDetail>;
  createExpense: (input: CreateExpenseInput, idempotencyKey: string) => Promise<Expense>;
  updateExpense: (id: ExpenseId, input: UpdateExpenseInput) => Promise<Expense>;
  deleteExpense: (id: ExpenseId) => Promise<void>;
  setSalary: (month: Month, amount: number) => Promise<Salary>;
  settleMonth: (month: Month, expected: Balance) => Promise<MonthSummary>;
  unsettleMonth: (month: Month) => Promise<MonthSummary>;
  settleAll: (expected: Balance, months: readonly Month[]) => Promise<MonthSummary[]>;
};

export type ImportApi = {
  importRows: (input: ImportInput, idempotencyKey: string) => Promise<ImportOutcome>;
};

export type Notify = {
  error: (message: string) => void;
  info: (message: string) => void;
  success: (message: string) => void;
};

export type ExpensesCacheEnv = {
  qc: QueryClient;
  api: ExpensesApi;
  online: () => boolean;
  notify: Notify;
};

export const OFFLINE_MESSAGE = "You're offline. Expenses need a connection to save.";

class OfflineError extends Error {
  constructor() {
    super(OFFLINE_MESSAGE);
    this.name = "OfflineError";
  }
}

type Snapshot = { restore: [QueryKey, unknown][] };

const snapshot = (qc: QueryClient, keys: readonly QueryKey[]): Snapshot => ({
  restore: keys.map((key) => [key, qc.getQueryData(key)]),
});

const rollback = (qc: QueryClient, context: Snapshot | undefined): void => {
  for (const [key, data] of context?.restore ?? []) qc.setQueryData(key, data);
};

// Invalidation waits a macrotask: TanStack awaits onSettled before the mutation
// leaves "pending", so a refetch started inside it races the rollback above.
const refreshAfterSettle = (qc: QueryClient): void => {
  setTimeout(() => void qc.invalidateQueries({ queryKey: EXPENSES_KEY }), 0);
};

const serverMonth = (qc: QueryClient): Month | null => {
  const overview = qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY);
  if (overview !== undefined) return overview.currentMonth;
  const detail = qc
    .getQueriesData<MonthDetail>({ queryKey: EXPENSES_KEY })
    .find(([key, data]) => key[1] === "month" && data !== undefined)?.[1];
  return detail?.currentMonth ?? null;
};

const namerFor = (qc: QueryClient): ((month: Month) => string) => {
  const current = serverMonth(qc);
  return current === null ? (month) => monthName(month, true) : monthNamer(current, monthName);
};

const failureMessage = (qc: QueryClient, error: unknown, fallback: string): string => {
  if (error instanceof OfflineError) return OFFLINE_MESSAGE;
  if (error instanceof ExpensesApiError && error.detail !== null) {
    return expensesErrorMessage(error.detail, namerFor(qc)) ?? fallback;
  }
  return fallback;
};

const failureHandler =
  (env: Pick<ExpensesCacheEnv, "qc" | "notify">, message: string) =>
  (error: unknown, _variables: unknown, context: Snapshot | undefined): void => {
    rollback(env.qc, context);
    env.notify.error(failureMessage(env.qc, error, message));
  };

const requireOnline = (env: ExpensesCacheEnv): void => {
  if (!env.online()) throw new OfflineError();
};

const pairOf = (d: { partners: MonthDetail["partners"] }): Pair => [
  d.partners[0].id,
  d.partners[1].id,
];

const newestFirst = (a: Expense, b: Expense): number =>
  a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1;

const withExpenses = (d: MonthDetail, expenses: Expense[]): MonthDetail => {
  const sorted = [...expenses].sort(newestFirst);
  const month = d.summary.month;
  return {
    ...d,
    expenses: sorted,
    summary: summarizeMonth(
      month,
      pairOf(d),
      sorted.map((e) => ({ ...e, month })),
      d.salaries,
      d.summary.status,
    ),
  };
};

const withSalaries = (d: MonthDetail, salaries: Salary[]): MonthDetail => {
  const month = d.summary.month;
  return {
    ...d,
    salaries,
    summary: summarizeMonth(
      month,
      pairOf(d),
      d.expenses.map((e) => ({ ...e, month })),
      salaries,
      d.summary.status,
    ),
  };
};

const updateMonth = (qc: QueryClient, month: Month, fn: (d: MonthDetail) => MonthDetail): void => {
  qc.setQueryData<MonthDetail>(monthKey(month), (d) => (d === undefined ? d : fn(d)));
};

const setMonthStatus = (qc: QueryClient, month: Month, status: MonthStatus): void =>
  updateMonth(qc, month, (d) => ({ ...d, summary: { ...d.summary, status } }));

const setOverviewStatus = (
  env: ExpensesCacheEnv,
  month: Month,
  status: { kind: "open" } | SettledStatus,
): void => {
  env.qc.setQueryData<ExpensesOverview>(OVERVIEW_KEY, (o) =>
    o === undefined
      ? o
      : {
          ...o,
          ledger: withMonthStatus(o.ledger, pairOf(o), month, status, o.currentMonth),
        },
  );
};

const keepServerSummary = (qc: QueryClient, summary: MonthSummary): void =>
  updateMonth(qc, summary.month, (d) => ({ ...d, summary }));

export const monthLockLookup =
  (qc: QueryClient) =>
  (month: Month): MonthLock | null => {
    const detail = qc.getQueryData<MonthDetail>(monthKey(month));
    if (detail !== undefined) return monthLock(detail.summary.status);
    const overview = qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY);
    return overview === undefined ? null : (ledgerLocks(overview.ledger).get(month) ?? null);
  };

const settlementKeys = (months: readonly Month[]): QueryKey[] => [
  OVERVIEW_KEY,
  ...months.map(monthKey),
];

const prepare = async (env: ExpensesCacheEnv, keys: readonly QueryKey[]): Promise<Snapshot> => {
  await Promise.all(keys.map((queryKey) => env.qc.cancelQueries({ queryKey })));
  return snapshot(env.qc, keys);
};

export const overviewQuery = (env: ExpensesCacheEnv) =>
  queryOptions({
    queryKey: OVERVIEW_KEY,
    queryFn: env.api.fetchOverview,
    meta: { persist: false },
  });

export const monthQuery = (env: ExpensesCacheEnv, month: Month) =>
  queryOptions({
    queryKey: monthKey(month),
    queryFn: () => env.api.fetchMonth(month),
    meta: { persist: false },
  });

export type CreateExpenseVariables = { input: CreateExpenseInput; key: string };

export const createExpenseMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<Expense, unknown, CreateExpenseVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ input, key }) => {
      requireOnline(env);
      return env.api.createExpense(input, key);
    },
    onMutate: async ({ input, key }) => {
      const month = monthOf(input.date);
      if (!env.online()) return { restore: [] };
      await env.qc.cancelQueries({ queryKey: monthKey(month) });
      const context = snapshot(env.qc, [monthKey(month)]);
      updateMonth(env.qc, month, (d) => {
        const me = d.partners.find((p) => p.id === d.me) ?? d.partners[0];
        const now = Date.now();
        const temp: Expense = {
          ...input,
          id: pendingExpenseId(key),
          origin: "manual",
          createdBy: { kind: "user", ...me },
          createdAt: now,
          updatedAt: now,
        };
        return withExpenses(d, [...d.expenses, temp]);
      });
      return context;
    },
    onSuccess: (created, { key }) => {
      updateMonth(env.qc, monthOf(created.date), (d) =>
        withExpenses(d, [
          ...d.expenses.filter((e) => e.id !== pendingExpenseId(key) && e.id !== created.id),
          created,
        ]),
      );
    },
    onError: failureHandler(env, "Couldn't save the expense. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type UpdateExpenseVariables = { id: ExpenseId; month: Month; input: UpdateExpenseInput };

export const updateExpenseMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<Expense, unknown, UpdateExpenseVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ id, input }) => {
      requireOnline(env);
      return env.api.updateExpense(id, input);
    },
    onMutate: async ({ id, month, input }) => {
      if (!env.online()) return { restore: [] };
      const target = input.date === undefined ? month : monthOf(input.date);
      const keys = target === month ? [monthKey(month)] : [monthKey(month), monthKey(target)];
      await Promise.all(keys.map((queryKey) => env.qc.cancelQueries({ queryKey })));
      const context = snapshot(env.qc, keys);
      const current = env.qc
        .getQueryData<MonthDetail>(monthKey(month))
        ?.expenses.find((e) => e.id === id);
      if (current === undefined) return context;
      const next: Expense = {
        ...current,
        date: input.date ?? current.date,
        description: input.description ?? current.description,
        amount: input.amount ?? current.amount,
        paidBy: input.paidBy ?? current.paidBy,
        split: input.split ?? current.split,
        updatedAt: Date.now(),
      };
      updateMonth(env.qc, month, (d) =>
        withExpenses(d, [
          ...d.expenses.filter((e) => e.id !== id),
          ...(target === month ? [next] : []),
        ]),
      );
      if (target !== month) {
        updateMonth(env.qc, target, (d) => withExpenses(d, [...d.expenses, next]));
      }
      return context;
    },
    onError: failureHandler(env, "Couldn't save the change. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type RemoveExpenseVariables = { id: ExpenseId; month: Month };

export const removeExpenseMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<void, unknown, RemoveExpenseVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ id }) => {
      requireOnline(env);
      return env.api.deleteExpense(id);
    },
    onMutate: async ({ id, month }) => {
      if (!env.online()) return { restore: [] };
      await env.qc.cancelQueries({ queryKey: monthKey(month) });
      const context = snapshot(env.qc, [monthKey(month)]);
      updateMonth(env.qc, month, (d) =>
        withExpenses(
          d,
          d.expenses.filter((e) => e.id !== id),
        ),
      );
      return context;
    },
    onError: failureHandler(env, "Couldn't delete the expense. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type SetSalaryVariables = { month: Month; amount: number };

export const setSalaryMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<Salary, unknown, SetSalaryVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ month, amount }) => {
      requireOnline(env);
      return env.api.setSalary(month, amount);
    },
    onMutate: async ({ month, amount }) => {
      if (!env.online()) return { restore: [] };
      await env.qc.cancelQueries({ queryKey: monthKey(month) });
      const context = snapshot(env.qc, [monthKey(month)]);
      updateMonth(env.qc, month, (d) =>
        withSalaries(d, [
          ...d.salaries.filter((s) => s.userId !== d.me),
          { userId: d.me, month, amount },
        ]),
      );
      return context;
    },
    onError: failureHandler(env, "Couldn't save your salary. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type SettleMonthVariables = { month: Month; expected: Balance };

export const settleMonthMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<MonthSummary, unknown, SettleMonthVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ month, expected }) => {
      requireOnline(env);
      return env.api.settleMonth(month, expected);
    },
    onMutate: async ({ month, expected }) => {
      if (!env.online()) return { restore: [] };
      const context = await prepare(env, settlementKeys([month]));
      const status = settledStatus(expected, Date.now());
      setMonthStatus(env.qc, month, status);
      setOverviewStatus(env, month, status);
      return context;
    },
    onSuccess: (summary) => {
      keepServerSummary(env.qc, summary);
      env.notify.success(`${namerFor(env.qc)(summary.month)} settled`);
    },
    onError: failureHandler(env, "Couldn't settle the month. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type UnsettleMonthVariables = { month: Month };

export const unsettleMonthMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<MonthSummary, unknown, UnsettleMonthVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ month }) => {
      requireOnline(env);
      return env.api.unsettleMonth(month);
    },
    onMutate: async ({ month }) => {
      if (!env.online()) return { restore: [] };
      const context = await prepare(env, settlementKeys([month]));
      setMonthStatus(env.qc, month, { kind: "open" });
      setOverviewStatus(env, month, { kind: "open" });
      return context;
    },
    onSuccess: (summary) => {
      keepServerSummary(env.qc, summary);
      env.notify.success(`${namerFor(env.qc)(summary.month)} settlement undone`);
    },
    onError: failureHandler(env, "Couldn't undo the settlement. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type SettleAllVariables = { expected: Balance; months: readonly Month[] };

export const settleAllMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<MonthSummary[], unknown, SettleAllVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ expected, months }) => {
      requireOnline(env);
      return env.api.settleAll(expected, months);
    },
    onMutate: async ({ months: seen }) => {
      if (!env.online()) return { restore: [] };
      const ledger = env.qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY)?.ledger;
      const months = ledger?.months.filter((s) => seen.includes(s.month)) ?? [];
      const context = await prepare(env, settlementKeys(months.map((s) => s.month)));
      const at = Date.now();
      for (const summary of months) {
        const status = settledStatus(summary.balance, at);
        setMonthStatus(env.qc, summary.month, status);
        setOverviewStatus(env, summary.month, status);
      }
      return context;
    },
    onSuccess: (summaries) => {
      for (const summary of summaries) keepServerSummary(env.qc, summary);
      env.notify.success(
        `${monthsSentence(
          summaries.map((s) => s.month),
          namerFor(env.qc),
        )} settled`,
      );
    },
    onError: failureHandler(env, "Couldn't settle up. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type ImportVariables = { input: ImportInput; key: string };

export const importMutation = (env: Omit<ExpensesCacheEnv, "api"> & { api: ImportApi }) =>
  mutationOptions<ImportOutcome, unknown, ImportVariables>({
    mutationKey: EXPENSES_KEY,
    networkMode: "always",
    mutationFn: ({ input, key }) => {
      if (!env.online()) throw new OfflineError();
      return env.api.importRows(input, key);
    },
    onError: (error) =>
      env.notify.error(
        error instanceof ExpensesApiError && error.detail?.kind === "month_locked"
          ? importRefusedMessage(error.detail.months, namerFor(env.qc))
          : failureMessage(
              env.qc,
              error,
              "The import didn't go through. Your selection is still here.",
            ),
      ),
    onSettled: () => refreshAfterSettle(env.qc),
  });
