import { describe, expect, test } from "bun:test";
import {
  type Balance,
  type Expense,
  type MonthDetail,
  parseDay,
  parseExpenseId,
  parseMonth,
  summarizeMonth,
} from "@hejmly/app-expenses/shared";
import { parseUserId } from "@hejmly/core/shared";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { ExpensesApiError } from "@/lib/expenses-api";
import {
  createExpenseMutation,
  type ExpensesApi,
  type ExpensesCacheEnv,
  importMutation,
  monthQuery,
  overviewQuery,
  removeExpenseMutation,
  setSalaryMutation,
  settleAllMutation,
  updateExpenseMutation,
} from "./cache.ts";
import { EXPENSES_KEY, monthKey } from "./keys.ts";

const A = parseUserId("u_a");
const B = parseUserId("u_b");
const NOV = parseMonth("2026-11");
const partners = [
  { id: A, name: "Basile", initial: "B" },
  { id: B, name: "Anna", initial: "A" },
] as const;

const expense = (id: string, over: Partial<Expense> = {}): Expense => ({
  id: parseExpenseId(id),
  date: parseDay("2026-11-03"),
  description: "Sofa",
  amount: 10000,
  paidBy: A,
  split: "equal",
  origin: "manual",
  createdBy: { kind: "user", ...partners[0] },
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const monthDetail = (expenses: Expense[]): MonthDetail => ({
  currency: "CHF",
  me: A,
  partners,
  summary: summarizeMonth(
    NOV,
    [A, B],
    expenses.map((e) => ({ ...e, month: NOV })),
    [],
    { kind: "open" },
  ),
  expenses,
  salaries: [],
  lastSalary: null,
});

const unexpected = (name: string) => () => Promise.reject(new Error(`unexpected ${name} call`));

const baseApi: ExpensesApi = {
  fetchOverview: unexpected("fetchOverview"),
  fetchMonth: unexpected("fetchMonth"),
  createExpense: unexpected("createExpense"),
  updateExpense: unexpected("updateExpense"),
  deleteExpense: unexpected("deleteExpense"),
  setSalary: unexpected("setSalary"),
  settleMonth: unexpected("settleMonth"),
  unsettleMonth: unexpected("unsettleMonth"),
  settleAll: unexpected("settleAll"),
};

type Harness = { env: ExpensesCacheEnv; errors: string[] };

const harness = (api: Partial<ExpensesApi>, online = true): Harness => {
  const errors: string[] = [];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    errors,
    env: {
      qc,
      api: { ...baseApi, ...api },
      online: () => online,
      notify: { error: (m) => errors.push(m), success: () => {}, info: () => {} },
    },
  };
};

const deferred = <T>() => {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("queries", () => {
  test("financial data is never written to the persisted offline cache", () => {
    const { env } = harness({});
    expect(overviewQuery(env).meta).toEqual({ persist: false });
    expect(monthQuery(env, NOV).meta).toEqual({ persist: false });
  });
});

describe("mutations", () => {
  test("every write is keyed so settle-up can wait for it to land", () => {
    const { env } = harness({});
    for (const options of [
      createExpenseMutation(env),
      updateExpenseMutation(env),
      removeExpenseMutation(env),
      setSalaryMutation(env),
      settleAllMutation(env),
      importMutation({ ...env, api: { importRows: () => new Promise(() => {}) } }),
    ]) {
      expect(options.mutationKey).toEqual([...EXPENSES_KEY]);
    }
  });
});

describe("create expense", () => {
  test("shows at once with the month recomputed; a failure rolls back and says why", async () => {
    const pending = deferred<Expense>();
    const { env, errors } = harness({ createExpense: () => pending.promise });
    env.qc.setQueryData(monthKey(NOV), monthDetail([]));
    const m = new MutationObserver(env.qc, createExpenseMutation(env));
    const run = m.mutate({
      input: {
        date: parseDay("2026-11-04"),
        description: "Lamp",
        amount: 5000,
        paidBy: A,
        split: "equal",
      },
      key: "k1",
    });
    await tick();
    const optimistic = env.qc.getQueryData<MonthDetail>(monthKey(NOV));
    expect(optimistic?.expenses.map((e) => e.description)).toEqual(["Lamp"]);
    expect(optimistic?.summary.balance).toEqual({ kind: "owes", from: B, to: A, amount: 2500 });

    pending.reject(new ExpensesApiError(500, "internal_error", "boom"));
    await run.catch(() => {});
    expect(env.qc.getQueryData<MonthDetail>(monthKey(NOV))?.expenses).toEqual([]);
    expect(errors).toEqual(["Couldn't save the expense. Try again."]);
  });

  test("offline, nothing is sent and nothing pretends to be saved", async () => {
    let called = false;
    const { env, errors } = harness(
      {
        createExpense: () => {
          called = true;
          return Promise.resolve(expense("x"));
        },
      },
      false,
    );
    env.qc.setQueryData(monthKey(NOV), monthDetail([]));
    const m = new MutationObserver(env.qc, createExpenseMutation(env));
    await m
      .mutate({
        input: {
          date: parseDay("2026-11-04"),
          description: "Lamp",
          amount: 5000,
          paidBy: A,
          split: "equal",
        },
        key: "k1",
      })
      .catch(() => {});
    expect(called).toBe(false);
    expect(env.qc.getQueryData<MonthDetail>(monthKey(NOV))?.expenses).toEqual([]);
    expect(errors).toEqual(["You're offline. Expenses need a connection to save."]);
  });
});

describe("update expense", () => {
  test("a partial edit keeps the untouched fields, and moving the date moves the row", async () => {
    const pending = deferred<Expense>();
    const { env } = harness({ updateExpense: () => pending.promise });
    const e = expense("e1");
    const oct = parseMonth("2026-10");
    env.qc.setQueryData(monthKey(NOV), monthDetail([e]));
    env.qc.setQueryData(monthKey(oct), {
      ...monthDetail([]),
      summary: summarizeMonth(oct, [A, B], [], [], { kind: "open" }),
    });
    const m = new MutationObserver(env.qc, updateExpenseMutation(env));
    const run = m.mutate({
      id: e.id,
      month: NOV,
      input: { date: parseDay("2026-10-31"), amount: undefined, description: undefined },
    });
    await tick();
    expect(env.qc.getQueryData<MonthDetail>(monthKey(NOV))?.expenses).toEqual([]);
    const moved = env.qc.getQueryData<MonthDetail>(monthKey(oct))?.expenses[0];
    expect(moved?.date).toBe(parseDay("2026-10-31"));
    expect(moved?.amount).toBe(10000);
    expect(moved?.description).toBe("Sofa");
    pending.resolve({ ...e, date: parseDay("2026-10-31") });
    await run;
  });
});

describe("remove expense", () => {
  test("disappears at once and comes back if the server refuses", async () => {
    const pending = deferred<void>();
    const { env, errors } = harness({ deleteExpense: () => pending.promise });
    const e = expense("e1");
    env.qc.setQueryData(monthKey(NOV), monthDetail([e]));
    const m = new MutationObserver(env.qc, removeExpenseMutation(env));
    const run = m.mutate({ id: e.id, month: NOV });
    await tick();
    expect(env.qc.getQueryData<MonthDetail>(monthKey(NOV))?.expenses).toEqual([]);
    pending.reject(new ExpensesApiError(500, null, "boom"));
    await run.catch(() => {});
    expect(env.qc.getQueryData<MonthDetail>(monthKey(NOV))?.expenses).toEqual([e]);
    expect(errors).toEqual(["Couldn't delete the expense. Try again."]);
  });
});

describe("salary", () => {
  test("setting my salary recomputes the month's split before the server answers", async () => {
    const pending = deferred<never>();
    const { env } = harness({ setSalary: () => pending.promise });
    const e = expense("e1", { split: "income" });
    env.qc.setQueryData(monthKey(NOV), {
      ...monthDetail([e]),
      salaries: [{ userId: B, month: NOV, amount: 300 }],
    });
    const m = new MutationObserver(env.qc, setSalaryMutation(env));
    void m.mutate({ month: NOV, amount: 100 }).catch(() => {});
    await tick();
    const d = env.qc.getQueryData<MonthDetail>(monthKey(NOV));
    expect(d?.summary.weights).toEqual({ kind: "ready", salaries: [100, 300] });
    expect(d?.summary.balance).toEqual({ kind: "owes", from: B, to: A, amount: 7500 });
  });
});

describe("settle all", () => {
  test("sends the balance the person saw, and a refusal says so", async () => {
    const sent: Balance[] = [];
    const { env, errors } = harness({
      settleAll: (expected) => {
        sent.push(expected);
        return Promise.reject(new ExpensesApiError(409, "settlement_stale", "stale"));
      },
    });
    const expected: Balance = { kind: "owes", from: B, to: A, amount: 3000 };
    const m = new MutationObserver(env.qc, settleAllMutation(env));
    await m.mutate({ expected }).catch(() => {});
    expect(sent).toEqual([expected]);
    expect(errors).toEqual(["Couldn't settle up. Try again."]);
  });

  test("offline, nothing is sent", async () => {
    let called = false;
    const { env, errors } = harness(
      {
        settleAll: () => {
          called = true;
          return Promise.resolve([]);
        },
      },
      false,
    );
    const m = new MutationObserver(env.qc, settleAllMutation(env));
    await m.mutate({ expected: { kind: "even" } }).catch(() => {});
    expect(called).toBe(false);
    expect(errors).toEqual(["You're offline. Expenses need a connection to save."]);
  });
});
