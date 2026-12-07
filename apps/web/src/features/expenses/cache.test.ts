import { afterEach, describe, expect, test } from "bun:test";
import {
  type Balance,
  computeLedger,
  type Expense,
  type ExpensesError,
  type ExpensesOverview,
  type LedgerExpense,
  type MonthDetail,
  type MonthStatus,
  type MonthSummary,
  parseDay,
  parseExpenseId,
  parseMonth,
  SETTLEMENT_RETENTION_MS,
  settledStatus,
  summarizeMonth,
} from "@hejmly/app-expenses/shared";
import { parseUserId } from "@hejmly/core/shared";
import { MutationObserver, onlineManager, QueryClient } from "@tanstack/react-query";

import { ExpensesApiError } from "@/lib/expenses-api";
import {
  createExpenseMutation,
  type ExpensesApi,
  type ExpensesCacheEnv,
  importMutation,
  monthLockLookup,
  monthQuery,
  OFFLINE_MESSAGE,
  overviewQuery,
  removeExpenseMutation,
  setSalaryMutation,
  settleAllMutation,
  settleMonthMutation,
  unsettleMonthMutation,
  updateExpenseMutation,
} from "./cache.ts";
import { EXPENSES_KEY, monthKey, OVERVIEW_KEY } from "./keys.ts";

const A = parseUserId("u_a");
const B = parseUserId("u_b");
const NOV = parseMonth("2026-11");
const OCT = parseMonth("2026-10");
const SEP = parseMonth("2026-09");
const DEC = parseMonth("2026-12");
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
  currentMonth: DEC,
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

type Harness = { env: ExpensesCacheEnv; errors: string[]; successes: string[] };

const harness = (api: Partial<ExpensesApi>, online = true): Harness => {
  const errors: string[] = [];
  const successes: string[] = [];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    errors,
    successes,
    env: {
      qc,
      api: { ...baseApi, ...api },
      online: () => online,
      notify: {
        error: (m) => errors.push(m),
        success: (m) => successes.push(m),
        info: () => {},
      },
    },
  };
};

const conflict = (detail: ExpensesError) => new ExpensesApiError(409, detail.kind, "", detail);

const LEDGER_EXPENSES: LedgerExpense[] = [
  { amount: 2000, paidBy: A, split: "equal", month: SEP },
  { amount: 6000, paidBy: A, split: "equal", month: OCT },
  { amount: 10000, paidBy: B, split: "equal", month: DEC },
];

const overviewWith = (
  closed: { month: typeof NOV; status: MonthStatus }[] = [],
  currentMonth = DEC,
) => {
  const settledOnly = closed.flatMap((c) =>
    c.status.kind === "open" ? [] : [{ month: c.month, status: c.status }],
  );
  const overview: ExpensesOverview = {
    currency: "CHF",
    me: A,
    partners,
    currentMonth,
    ledger: computeLedger([A, B], LEDGER_EXPENSES, [], settledOnly, currentMonth),
  };
  return overview;
};

const monthOf = (overview: ExpensesOverview, month: typeof NOV): MonthSummary => {
  const found = overview.ledger.months.find((m) => m.month === month);
  if (found === undefined) throw new Error(`fixture has no ${month}`);
  return found;
};

const detailFor = (summary: MonthSummary): MonthDetail => ({
  currency: "CHF",
  me: A,
  partners,
  currentMonth: DEC,
  summary,
  expenses: [],
  salaries: [],
  lastSalary: null,
});

const OCT_OWED: Balance = { kind: "owes", from: B, to: A, amount: 3000 };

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
  afterEach(() => onlineManager.setOnline(true));

  test("offline, every write says so at once instead of waiting to run later", async () => {
    onlineManager.setOnline(false);
    const sent: string[] = [];
    const record = (name: string) => () => {
      sent.push(name);
      return Promise.reject(new Error("sent"));
    };
    const { env, errors } = harness(
      {
        createExpense: record("create"),
        updateExpense: record("update"),
        deleteExpense: record("delete"),
        setSalary: record("salary"),
        settleMonth: record("settle"),
        unsettleMonth: record("unsettle"),
        settleAll: record("settleAll"),
      },
      false,
    );
    const input = {
      date: parseDay("2026-11-04"),
      description: "Lamp",
      amount: 5000,
      paidBy: A,
      split: "equal" as const,
    };
    const runs = [
      new MutationObserver(env.qc, createExpenseMutation(env)).mutate({ input, key: "k" }),
      new MutationObserver(env.qc, updateExpenseMutation(env)).mutate({
        id: parseExpenseId("e1"),
        month: NOV,
        input: { amount: 1 },
      }),
      new MutationObserver(env.qc, removeExpenseMutation(env)).mutate({
        id: parseExpenseId("e1"),
        month: NOV,
      }),
      new MutationObserver(env.qc, setSalaryMutation(env)).mutate({ month: NOV, amount: 1 }),
      new MutationObserver(env.qc, settleMonthMutation(env)).mutate({
        month: OCT,
        expected: OCT_OWED,
      }),
      new MutationObserver(env.qc, unsettleMonthMutation(env)).mutate({ month: OCT }),
      new MutationObserver(env.qc, settleAllMutation(env)).mutate({
        expected: OCT_OWED,
        months: [OCT],
      }),
      new MutationObserver(
        env.qc,
        importMutation({ ...env, api: { importRows: record("import") } }),
      ).mutate({ input: { paidBy: A, rows: [] }, key: "k" }),
    ];
    const outcomes = await Promise.race([
      Promise.allSettled(runs),
      new Promise<"paused">((resolve) => setTimeout(() => resolve("paused"), 200)),
    ]);
    expect(outcomes === "paused" ? "paused" : outcomes.map((o) => o.status)).toEqual(
      Array.from({ length: 8 }, () => "rejected"),
    );
    expect(sent).toEqual([]);
    expect(errors).toEqual(Array.from({ length: 8 }, () => OFFLINE_MESSAGE));
    expect(
      env.qc
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused),
    ).toEqual([]);
  });

  test("every write is keyed so settle-up can wait for it to land", () => {
    const { env } = harness({});
    for (const options of [
      createExpenseMutation(env),
      updateExpenseMutation(env),
      removeExpenseMutation(env),
      setSalaryMutation(env),
      settleMonthMutation(env),
      settleAllMutation(env),
      unsettleMonthMutation(env),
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

describe("settle month", () => {
  test("locks the month and updates the overview at once; the server's answer is kept", async () => {
    const pending = deferred<MonthSummary>();
    const sent: Balance[] = [];
    const { env, successes } = harness({
      settleMonth: (_month, expected) => {
        sent.push(expected);
        return pending.promise;
      },
    });
    const overview = overviewWith();
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    env.qc.setQueryData(monthKey(OCT), detailFor(monthOf(overview, OCT)));
    const m = new MutationObserver(env.qc, settleMonthMutation(env));
    const run = m.mutate({ month: OCT, expected: OCT_OWED });
    await tick();

    expect(sent).toEqual([OCT_OWED]);
    expect(env.qc.getQueryData<MonthDetail>(monthKey(OCT))?.summary.status).toMatchObject({
      kind: "settled",
      settlement: OCT_OWED,
    });
    const ledger = env.qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY)?.ledger;
    expect(ledger?.months.find((s) => s.month === OCT)?.status.kind).toBe("settled");
    expect(ledger?.balance).toEqual({ kind: "owes", from: A, to: B, amount: 4000 });
    expect(ledger?.settleable).toEqual({
      months: [SEP],
      balance: { kind: "owes", from: B, to: A, amount: 1000 },
    });

    const fromServer = { ...monthOf(overview, OCT), status: settledStatus(OCT_OWED, 42) };
    pending.resolve(fromServer);
    await run;
    expect(env.qc.getQueryData<MonthDetail>(monthKey(OCT))?.summary.status).toEqual(
      fromServer.status,
    );
    expect(successes).toEqual(["October settled"]);
  });

  test("settleability follows the server's current month, not the device's date", async () => {
    const { env } = harness({ settleMonth: () => new Promise(() => {}) });
    const nextYear = parseMonth("2027-01");
    env.qc.setQueryData(OVERVIEW_KEY, overviewWith([], nextYear));
    const m = new MutationObserver(env.qc, settleMonthMutation(env));
    void m.mutate({ month: OCT, expected: OCT_OWED });
    await tick();
    expect(env.qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY)?.ledger.settleable.months).toEqual([
      DEC,
      SEP,
    ]);
  });

  test("a month from another year is named with its year", async () => {
    const lastYear = parseMonth("2025-10");
    const { env, successes } = harness({
      settleMonth: () =>
        Promise.resolve({
          ...summarizeMonth(lastYear, [A, B], [], [], { kind: "open" }),
          status: settledStatus({ kind: "even" }, 1),
        }),
    });
    env.qc.setQueryData(OVERVIEW_KEY, overviewWith());
    await new MutationObserver(env.qc, settleMonthMutation(env)).mutate({
      month: lastYear,
      expected: { kind: "even" },
    });
    expect(successes).toEqual(["October 2025 settled"]);
  });

  test("a stale balance rolls both caches back and says so", async () => {
    const pending = deferred<MonthSummary>();
    const { env, errors } = harness({ settleMonth: () => pending.promise });
    const overview = overviewWith();
    const detail = detailFor(monthOf(overview, OCT));
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    env.qc.setQueryData(monthKey(OCT), detail);
    const m = new MutationObserver(env.qc, settleMonthMutation(env));
    const run = m.mutate({ month: OCT, expected: OCT_OWED });
    await tick();
    pending.reject(
      conflict({ kind: "settlement_stale", expected: OCT_OWED, actual: { kind: "even" } }),
    );
    await run.catch(() => {});
    expect(env.qc.getQueryData(OVERVIEW_KEY)).toEqual(overview);
    expect(env.qc.getQueryData(monthKey(OCT))).toEqual(detail);
    expect(errors).toEqual(["The balance changed. Check the new amount and try again."]);
  });

  test("offline, nothing is sent and nothing changes", async () => {
    let called = false;
    const { env, errors } = harness(
      {
        settleMonth: () => {
          called = true;
          return Promise.reject(new Error("sent"));
        },
      },
      false,
    );
    const overview = overviewWith();
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    const m = new MutationObserver(env.qc, settleMonthMutation(env));
    await m.mutate({ month: OCT, expected: OCT_OWED }).catch(() => {});
    expect(called).toBe(false);
    expect(env.qc.getQueryData(OVERVIEW_KEY)).toEqual(overview);
    expect(errors).toEqual(["You're offline. Expenses need a connection to save."]);
  });
});

describe("undo settlement", () => {
  const settledOct = settledStatus(OCT_OWED, Date.now());

  test("reopens the month at once and puts it back in the balance", async () => {
    const pending = deferred<MonthSummary>();
    const { env, successes } = harness({ unsettleMonth: () => pending.promise });
    const overview = overviewWith([{ month: OCT, status: settledOct }]);
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    env.qc.setQueryData(monthKey(OCT), detailFor(monthOf(overview, OCT)));
    const m = new MutationObserver(env.qc, unsettleMonthMutation(env));
    const run = m.mutate({ month: OCT });
    await tick();
    expect(env.qc.getQueryData<MonthDetail>(monthKey(OCT))?.summary.status).toEqual({
      kind: "open",
    });
    expect(env.qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY)?.ledger).toEqual(
      overviewWith().ledger,
    );
    pending.resolve({ ...monthOf(overview, OCT), status: { kind: "open" } });
    await run;
    expect(successes).toEqual(["October settlement undone"]);
  });

  test("a month whose details are gone stays settled and says why", async () => {
    const pending = deferred<MonthSummary>();
    const { env, errors } = harness({ unsettleMonth: () => pending.promise });
    const overview = overviewWith([{ month: OCT, status: settledOct }]);
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    const m = new MutationObserver(env.qc, unsettleMonthMutation(env));
    const run = m.mutate({ month: OCT });
    await tick();
    pending.reject(conflict({ kind: "month_archived", month: OCT }));
    await run.catch(() => {});
    expect(env.qc.getQueryData(OVERVIEW_KEY)).toEqual(overview);
    expect(errors).toEqual([
      "October's details are already deleted, so the settlement can't be undone.",
    ]);
  });
});

describe("settle all", () => {
  test("settles the months the person saw at once, each with its own balance", async () => {
    const pending = deferred<MonthSummary[]>();
    const sent: [Balance, string[]][] = [];
    const { env, successes } = harness({
      settleAll: (expected, months) => {
        sent.push([expected, [...months]]);
        return pending.promise;
      },
    });
    const overview = overviewWith();
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    env.qc.setQueryData(monthKey(SEP), detailFor(monthOf(overview, SEP)));
    const m = new MutationObserver(env.qc, settleAllMutation(env));
    const run = m.mutate({ expected: overview.ledger.settleable.balance, months: [SEP, OCT] });
    await tick();

    expect(sent).toEqual([[{ kind: "owes", from: B, to: A, amount: 4000 }, [SEP, OCT]]]);
    const ledger = env.qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY)?.ledger;
    expect(ledger?.months.map((s) => [s.month, s.status.kind])).toEqual([
      [DEC, "open"],
      [OCT, "settled"],
      [SEP, "settled"],
    ]);
    expect(ledger?.months.find((s) => s.month === SEP)?.status).toMatchObject({
      settlement: { kind: "owes", from: B, to: A, amount: 1000 },
    });
    expect(ledger?.balance).toEqual({ kind: "owes", from: A, to: B, amount: 5000 });
    expect(ledger?.settleable).toEqual({ months: [], balance: { kind: "even" } });
    expect(env.qc.getQueryData<MonthDetail>(monthKey(SEP))?.summary.status.kind).toBe("settled");

    pending.resolve([
      { ...monthOf(overview, OCT), status: settledStatus(OCT_OWED, 1) },
      { ...monthOf(overview, SEP), status: settledStatus(monthOf(overview, SEP).balance, 1) },
    ]);
    await run;
    expect(successes).toEqual(["September and October settled"]);
  });

  test("a refusal rolls back and says what changed", async () => {
    const { env, errors } = harness({
      settleAll: () =>
        Promise.reject(
          conflict({ kind: "settlement_stale", expected: OCT_OWED, actual: { kind: "even" } }),
        ),
    });
    const overview = overviewWith();
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    const m = new MutationObserver(env.qc, settleAllMutation(env));
    await m.mutate({ expected: OCT_OWED, months: [SEP, OCT] }).catch(() => {});
    expect(env.qc.getQueryData(OVERVIEW_KEY)).toEqual(overview);
    expect(errors).toEqual(["The balance changed. Check the new amount and try again."]);
  });

  test("counts the months once there are more than two", async () => {
    const { env, successes } = harness({
      settleAll: () =>
        Promise.resolve(
          [SEP, OCT, NOV].map((month) => ({
            ...summarizeMonth(month, [A, B], [], [], { kind: "open" }),
            status: settledStatus({ kind: "even" }, 1),
          })),
        ),
    });
    const m = new MutationObserver(env.qc, settleAllMutation(env));
    await m.mutate({ expected: { kind: "even" }, months: [SEP, OCT, NOV] });
    expect(successes).toEqual(["3 months settled"]);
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
    await m.mutate({ expected: { kind: "even" }, months: [OCT] }).catch(() => {});
    expect(called).toBe(false);
    expect(errors).toEqual(["You're offline. Expenses need a connection to save."]);
  });
});

describe("locked months", () => {
  test("a write to a settled month says how to change it", async () => {
    const { env, errors } = harness({
      createExpense: () =>
        Promise.reject(
          conflict({ kind: "month_locked", months: [{ month: NOV, status: "settled" }] }),
        ),
    });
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
    expect(env.qc.getQueryData<MonthDetail>(monthKey(NOV))?.expenses).toEqual([]);
    expect(errors).toEqual(["November is settled. Undo the settlement to change it."]);
  });

  test("an import refused because a month got settled says nothing was imported", async () => {
    const { env, errors } = harness({});
    env.qc.setQueryData(OVERVIEW_KEY, overviewWith());
    const m = new MutationObserver(
      env.qc,
      importMutation({
        ...env,
        api: {
          importRows: () =>
            Promise.reject(
              conflict({ kind: "month_locked", months: [{ month: OCT, status: "settled" }] }),
            ),
        },
      }),
    );
    await m.mutate({ input: { paidBy: A, rows: [] }, key: "k" }).catch(() => {});
    expect(errors).toEqual([
      "Nothing was imported: October was settled meanwhile. Its rows are now greyed out.",
    ]);
  });

  test("the lock lookup prefers the month's own cache, then the overview", () => {
    const { env } = harness({});
    const lockOf = monthLockLookup(env.qc);
    expect(lockOf(OCT)).toBeNull();
    const archivedSep: MonthStatus = {
      kind: "archived",
      settledAt: 1,
      purgedAt: 1 + SETTLEMENT_RETENTION_MS,
      total: 2000,
      settlement: { kind: "even" },
    };
    const overview = overviewWith([
      { month: OCT, status: settledStatus(OCT_OWED, 1) },
      { month: SEP, status: archivedSep },
    ]);
    env.qc.setQueryData(OVERVIEW_KEY, overview);
    expect(lockOf(OCT)).toBe("settled");
    expect(lockOf(SEP)).toBe("archived");
    expect(lockOf(DEC)).toBeNull();
    env.qc.setQueryData(
      monthKey(OCT),
      detailFor({ ...monthOf(overview, OCT), status: { kind: "open" } }),
    );
    expect(lockOf(OCT)).toBeNull();
  });
});
