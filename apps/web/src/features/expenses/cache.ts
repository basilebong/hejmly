import {
  balanceWithTransfer,
  type CreateExpenseInput,
  type CreateTransferInput,
  type Expense,
  type ExpenseId,
  type ExpensesOverview,
  type ImportInput,
  type ImportOutcome,
  type Month,
  type MonthDetail,
  monthOf,
  type Pair,
  pendingExpenseId,
  type Salary,
  summarizeMonth,
  type Transfer,
  type TransferId,
  type UpdateExpenseInput,
} from "@hejmly/app-expenses/shared";
import {
  mutationOptions,
  type QueryClient,
  type QueryKey,
  queryOptions,
} from "@tanstack/react-query";

import { EXPENSES_KEY, monthKey, OVERVIEW_KEY } from "./keys.ts";

export type ExpensesApi = {
  fetchOverview: () => Promise<ExpensesOverview>;
  fetchMonth: (month: Month) => Promise<MonthDetail>;
  createExpense: (input: CreateExpenseInput, idempotencyKey: string) => Promise<Expense>;
  updateExpense: (id: ExpenseId, input: UpdateExpenseInput) => Promise<Expense>;
  deleteExpense: (id: ExpenseId) => Promise<void>;
  setSalary: (month: Month, amount: number) => Promise<Salary>;
  createTransfer: (input: CreateTransferInput, idempotencyKey: string) => Promise<Transfer>;
  deleteTransfer: (id: TransferId) => Promise<void>;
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

const failureHandler =
  (env: ExpensesCacheEnv, message: string) =>
  (error: unknown, _variables: unknown, context: Snapshot | undefined): void => {
    rollback(env.qc, context);
    env.notify.error(error instanceof OfflineError ? OFFLINE_MESSAGE : message);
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
    ),
  };
};

const updateMonth = (qc: QueryClient, month: Month, fn: (d: MonthDetail) => MonthDetail): void => {
  qc.setQueryData<MonthDetail>(monthKey(month), (d) => (d === undefined ? d : fn(d)));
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

export type CreateTransferVariables = { input: CreateTransferInput; key: string };

export const createTransferMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<Transfer, unknown, CreateTransferVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    mutationFn: ({ input, key }) => {
      requireOnline(env);
      return env.api.createTransfer(input, key);
    },
    onMutate: async ({ input }) => {
      if (!env.online()) return { restore: [] };
      await env.qc.cancelQueries({ queryKey: OVERVIEW_KEY });
      const context = snapshot(env.qc, [OVERVIEW_KEY]);
      env.qc.setQueryData<ExpensesOverview>(OVERVIEW_KEY, (o) =>
        o === undefined
          ? o
          : {
              ...o,
              ledger: {
                ...o.ledger,
                balance: balanceWithTransfer(pairOf(o), o.ledger.balance, input, "add"),
              },
            },
      );
      return context;
    },
    onError: failureHandler(env, "Couldn't record the settle-up. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type RemoveTransferVariables = { id: TransferId };

export const removeTransferMutation = (env: ExpensesCacheEnv) =>
  mutationOptions<void, unknown, RemoveTransferVariables, Snapshot>({
    mutationKey: EXPENSES_KEY,
    mutationFn: ({ id }) => {
      requireOnline(env);
      return env.api.deleteTransfer(id);
    },
    onMutate: async ({ id }) => {
      if (!env.online()) return { restore: [] };
      await env.qc.cancelQueries({ queryKey: OVERVIEW_KEY });
      const context = snapshot(env.qc, [OVERVIEW_KEY]);
      env.qc.setQueryData<ExpensesOverview>(OVERVIEW_KEY, (o) => {
        if (o === undefined) return o;
        const removed = o.transfers.find((t) => t.id === id);
        if (removed === undefined) return o;
        return {
          ...o,
          transfers: o.transfers.filter((t) => t.id !== id),
          ledger: {
            ...o.ledger,
            balance: balanceWithTransfer(pairOf(o), o.ledger.balance, removed, "remove"),
          },
        };
      });
      return context;
    },
    onError: failureHandler(env, "Couldn't remove the settle-up. Try again."),
    onSettled: () => refreshAfterSettle(env.qc),
  });

export type ImportVariables = { input: ImportInput; key: string };

export const importMutation = (env: Omit<ExpensesCacheEnv, "api"> & { api: ImportApi }) =>
  mutationOptions<ImportOutcome, unknown, ImportVariables>({
    mutationKey: EXPENSES_KEY,
    mutationFn: ({ input, key }) => {
      if (!env.online()) throw new OfflineError();
      return env.api.importRows(input, key);
    },
    onError: (error) =>
      env.notify.error(
        error instanceof OfflineError
          ? OFFLINE_MESSAGE
          : "The import didn't go through. Your selection is still here.",
      ),
    onSettled: () => refreshAfterSettle(env.qc),
  });
