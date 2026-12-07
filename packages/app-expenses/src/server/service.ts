import type { Db } from "@hejmly/core/server";
import { and, asc, desc, eq, gte, isNotNull, isNull, lt, lte } from "@hejmly/core/server/drizzle";
import { users } from "@hejmly/core/server/schema";
import { err, ok, parseUserId, type Result, type UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import { monotonicFactory } from "ulid";
import * as v from "valibot";
import {
  type Balance,
  type ClosedMonth,
  type CreateExpenseInput,
  computeLedger,
  dayInZone,
  type Expense,
  type ExpenseId,
  type ExpensesError,
  type ExpensesOverview,
  type Fingerprint,
  FingerprintSchema,
  type Household,
  type ImportInput,
  type ImportOutcome,
  type LedgerExpense,
  type LockedMonth,
  type Month,
  type MonthDetail,
  type MonthSummary,
  monthLock,
  monthOf,
  monthSettleability,
  monthUnsettleability,
  type Pair,
  parseExpenseId,
  parseMonth,
  type Salary,
  SETTLEMENT_RETENTION_MS,
  type Settleable,
  SplitSchema,
  sameBalance,
  sameSettleable,
  settledStatus,
  statusOf,
  summarizeMonth,
  type UpdateExpenseInput,
} from "../shared/index.ts";
import {
  type ExpenseInsert,
  expensesHousehold,
  expensesItems,
  expensesSalaries,
  expensesSettlements,
} from "./schema.ts";
import { rowToClosedMonth, rowToExpense, rowToSalary, toPartner } from "./serialize.ts";

export type ImportReceipt = ImportOutcome & { createdAt: number };
export type PurgeReport = { months: Month[]; salaryMonths: Month[] };
export type AddedExpense = { id: ExpenseId; month: Month };

export type ExpensesService = {
  household(viewer: UserId): Promise<Result<Household, ExpensesError>>;
  overview(viewer: UserId): Promise<Result<ExpensesOverview, ExpensesError>>;
  month(viewer: UserId, month: Month): Promise<Result<MonthDetail, ExpensesError>>;
  createExpense(viewer: UserId, input: CreateExpenseInput): Promise<Result<Expense, ExpensesError>>;
  updateExpense(
    viewer: UserId,
    id: ExpenseId,
    input: UpdateExpenseInput,
  ): Promise<Result<Expense, ExpensesError>>;
  removeExpense(viewer: UserId, id: ExpenseId): Promise<Result<{ id: ExpenseId }, ExpensesError>>;
  importRows(viewer: UserId, input: ImportInput): Promise<Result<ImportReceipt, ExpensesError>>;
  addedBetween(
    viewer: UserId,
    from: number,
    to: number,
  ): Promise<Result<AddedExpense[], ExpensesError>>;
  knownFingerprints(viewer: UserId, paidBy: UserId): Promise<Result<Fingerprint[], ExpensesError>>;
  setSalary(viewer: UserId, month: Month, amount: number): Promise<Result<Salary, ExpensesError>>;
  settleMonth(
    viewer: UserId,
    month: Month,
    expected: Balance,
  ): Promise<Result<MonthSummary, ExpensesError>>;
  settleAll(viewer: UserId, seen: Settleable): Promise<Result<MonthSummary[], ExpensesError>>;
  unsettleMonth(viewer: UserId, month: Month): Promise<Result<MonthSummary, ExpensesError>>;
  purgeDue(now: Date): Promise<Result<PurgeReport, ExpensesError>>;
};

export type ExpensesServiceOptions = {
  isMember: (email: string | null) => boolean;
  currency: string;
  timeZone: string;
  now?: () => Date;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | Tx;

type Access = { pair: Pair; household: Household };

const authorColumns = { id: users.id, name: users.name } as const;

const byId = (a: { id: string }, b: { id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

const oldestFirst = (a: Month, b: Month): number => (a < b ? -1 : a > b ? 1 : 0);

export const createExpensesService = (
  db: Db,
  { isMember, currency, timeZone, now = () => new Date() }: ExpensesServiceOptions,
): ExpensesService => {
  const nextId = monotonicFactory();

  const currentMonth = (at: Date): Month => monthOf(dayInZone(at, timeZone));

  const access = (reader: Reader, viewer: UserId): Result<Access, ExpensesError> => {
    const members = reader
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .all()
      .filter((row) => isMember(row.email))
      .sort(byId);
    const [first, second] = members;
    if (members.length !== 2 || first === undefined || second === undefined) {
      return err({ kind: "not_a_pair", members: members.length });
    }
    const partners = [toPartner(first), toPartner(second)] as const;
    const pair: Pair = [partners[0].id, partners[1].id];
    const pin = reader.select().from(expensesHousehold).limit(1).all()[0];
    if (pin !== undefined) {
      if (pin.firstUserId !== pair[0] || pin.secondUserId !== pair[1]) {
        return err({ kind: "household_changed" });
      }
      if (pin.currency !== currency) return err({ kind: "currency_changed", stored: pin.currency });
    }
    if (viewer !== pair[0] && viewer !== pair[1]) return err({ kind: "not_a_partner" });
    return ok({ pair, household: { currency, me: viewer, partners } });
  };

  const writeAccess = (tx: Tx, viewer: UserId, at: Date): Result<Access, ExpensesError> => {
    const a = access(tx, viewer);
    if (a.kind === "err") return a;
    tx.insert(expensesHousehold)
      .values({
        slot: 1,
        firstUserId: a.value.pair[0],
        secondUserId: a.value.pair[1],
        currency,
        createdAt: at,
      })
      .onConflictDoNothing()
      .run();
    return a;
  };

  const partnerProblem = (pair: Pair, ...ids: (UserId | undefined)[]): ExpensesError | null => {
    const outsider = ids.find((id) => id !== undefined && id !== pair[0] && id !== pair[1]);
    return outsider === undefined ? null : { kind: "partner_not_found", id: outsider };
  };

  const readExpense = (reader: Reader, id: ExpenseId): Expense | null => {
    const row = reader
      .select({ expense: expensesItems, author: authorColumns })
      .from(expensesItems)
      .leftJoin(users, eq(users.id, expensesItems.createdByUserId))
      .where(eq(expensesItems.id, id))
      .limit(1)
      .all()[0];
    return row === undefined ? null : rowToExpense(row.expense, row.author);
  };

  const readSalaries = (reader: Reader): Salary[] =>
    reader
      .select({
        userId: expensesSalaries.userId,
        month: expensesSalaries.month,
        amount: expensesSalaries.amount,
      })
      .from(expensesSalaries)
      .all()
      .map(rowToSalary);

  const readLedgerExpenses = (reader: Reader, month?: Month): LedgerExpense[] =>
    reader
      .select({
        amount: expensesItems.amount,
        paidBy: expensesItems.paidByUserId,
        split: expensesItems.split,
        month: expensesItems.month,
      })
      .from(expensesItems)
      .where(month === undefined ? undefined : eq(expensesItems.month, month))
      .all()
      .map((r) => ({
        amount: r.amount,
        paidBy: parseUserId(r.paidBy),
        split: v.parse(SplitSchema, r.split),
        month: parseMonth(r.month),
      }));

  const readClosed = (reader: Reader): ClosedMonth[] =>
    reader.select().from(expensesSettlements).all().map(rowToClosedMonth);

  const lockedAmong = (reader: Reader, months: readonly Month[]): ExpensesError | null => {
    const closed = readClosed(reader);
    const locked = [...new Set(months)].sort(oldestFirst).flatMap((month): LockedMonth[] => {
      const status = monthLock(statusOf(closed, month));
      return status === null ? [] : [{ month, status }];
    });
    return locked.length === 0 ? null : { kind: "month_locked", months: locked };
  };

  const summaryOf = (reader: Reader, pair: Pair, month: Month): MonthSummary =>
    summarizeMonth(
      month,
      pair,
      readLedgerExpenses(reader, month),
      readSalaries(reader),
      statusOf(readClosed(reader), month),
    );

  const insertSettlement = (
    tx: Tx,
    viewer: UserId,
    summary: MonthSummary,
    at: Date,
  ): MonthSummary => {
    const settlement = summary.balance;
    const direction =
      settlement.kind === "owes"
        ? { fromUserId: settlement.from, toUserId: settlement.to, amount: settlement.amount }
        : { fromUserId: null, toUserId: null, amount: 0 };
    const status = settledStatus(settlement, at.getTime());
    tx.insert(expensesSettlements)
      .values({
        month: summary.month,
        settledAt: at,
        purgeAt: new Date(status.purgeAt),
        purgedAt: null,
        settledByUserId: viewer,
        ...direction,
        total: summary.total,
      })
      .run();
    return { ...summary, status };
  };

  const write = <T>(fn: (tx: Tx) => Result<T, ExpensesError>): Result<T, ExpensesError> =>
    db.transaction(fn, { behavior: "immediate" });

  const read = <T>(fn: (tx: Tx) => Result<T, ExpensesError>): Result<T, ExpensesError> =>
    db.transaction(fn, { behavior: "deferred" });

  return {
    async household(viewer) {
      return read((tx) => {
        const a = access(tx, viewer);
        return a.kind === "err" ? a : ok(a.value.household);
      });
    },

    async overview(viewer) {
      const at = now();
      return read((tx) => {
        const a = access(tx, viewer);
        if (a.kind === "err") return a;
        const current = currentMonth(at);
        const ledger = computeLedger(
          a.value.pair,
          readLedgerExpenses(tx),
          readSalaries(tx),
          readClosed(tx),
          current,
        );
        return ok({ ...a.value.household, currentMonth: current, ledger });
      });
    },

    async month(viewer, month) {
      const at = now();
      return read((tx) => {
        const a = access(tx, viewer);
        if (a.kind === "err") return a;
        const status = statusOf(readClosed(tx), month);
        const expenses = tx
          .select({ expense: expensesItems, author: authorColumns })
          .from(expensesItems)
          .leftJoin(users, eq(users.id, expensesItems.createdByUserId))
          .where(eq(expensesItems.month, month))
          .orderBy(desc(expensesItems.date), desc(expensesItems.createdAt), desc(expensesItems.id))
          .all()
          .map((r) => rowToExpense(r.expense, r.author));
        const salaries = readSalaries(tx).filter((s) => s.month === month);
        const last =
          status.kind === "open"
            ? tx
                .select({
                  userId: expensesSalaries.userId,
                  month: expensesSalaries.month,
                  amount: expensesSalaries.amount,
                })
                .from(expensesSalaries)
                .where(and(eq(expensesSalaries.userId, viewer), lt(expensesSalaries.month, month)))
                .orderBy(desc(expensesSalaries.month))
                .limit(1)
                .all()[0]
            : undefined;
        const summary = summarizeMonth(
          month,
          a.value.pair,
          expenses.map((e) => ({ ...e, month })),
          salaries,
          status,
        );
        return ok({
          ...a.value.household,
          currentMonth: currentMonth(at),
          summary,
          expenses,
          salaries,
          lastSalary: last === undefined ? null : rowToSalary(last),
        });
      });
    },

    async createExpense(viewer, input) {
      const id = parseExpenseId(nextId());
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.paidBy);
        if (problem !== null) return err(problem);
        const locked = lockedAmong(tx, [monthOf(input.date)]);
        if (locked !== null) return err(locked);
        tx.insert(expensesItems)
          .values({
            id,
            date: input.date,
            month: monthOf(input.date),
            description: input.description,
            amount: input.amount,
            paidByUserId: input.paidBy,
            split: input.split,
            origin: "manual",
            fingerprint: null,
            createdByUserId: viewer,
            createdAt: at,
            updatedAt: at,
          })
          .run();
        const created = readExpense(tx, id);
        return created === null ? err({ kind: "expense_not_found", id }) : ok(created);
      });
    },

    async updateExpense(viewer, id, input) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.paidBy);
        if (problem !== null) return err(problem);
        const current = readExpense(tx, id);
        if (current === null) return err({ kind: "expense_not_found", id });
        const locked = lockedAmong(tx, [
          monthOf(current.date),
          ...(input.date === undefined ? [] : [monthOf(input.date)]),
        ]);
        if (locked !== null) return err(locked);
        if (
          current.origin === "import" &&
          input.paidBy !== undefined &&
          input.paidBy !== current.paidBy
        ) {
          return err({
            kind: "invalid_input",
            message: "An imported expense keeps the payer of the statement it came from.",
          });
        }
        const patch: Partial<ExpenseInsert> & { updatedAt: Date } = { updatedAt: at };
        if (input.date !== undefined) {
          patch.date = input.date;
          patch.month = monthOf(input.date);
        }
        if (input.description !== undefined) patch.description = input.description;
        if (input.amount !== undefined) patch.amount = input.amount;
        if (input.paidBy !== undefined) patch.paidByUserId = input.paidBy;
        if (input.split !== undefined) patch.split = input.split;
        const updated = tx
          .update(expensesItems)
          .set(patch)
          .where(eq(expensesItems.id, id))
          .returning({ id: expensesItems.id })
          .all();
        if (updated.length === 0) return err({ kind: "expense_not_found", id });
        const expense = readExpense(tx, id);
        return expense === null ? err({ kind: "expense_not_found", id }) : ok(expense);
      });
    },

    async removeExpense(viewer, id) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const current = readExpense(tx, id);
        if (current === null) return err({ kind: "expense_not_found", id });
        const locked = lockedAmong(tx, [monthOf(current.date)]);
        if (locked !== null) return err(locked);
        const removed = tx
          .delete(expensesItems)
          .where(eq(expensesItems.id, id))
          .returning({ id: expensesItems.id })
          .all();
        return removed.length === 0 ? err({ kind: "expense_not_found", id }) : ok({ id });
      });
    },

    async importRows(viewer, input) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.paidBy);
        if (problem !== null) return err(problem);
        const locked = lockedAmong(
          tx,
          input.rows.map((row) => monthOf(row.date)),
        );
        if (locked !== null) return err(locked);
        let created = 0;
        for (const row of input.rows) {
          const inserted = tx
            .insert(expensesItems)
            .values({
              id: nextId(),
              date: row.date,
              month: monthOf(row.date),
              description: row.description,
              amount: row.amount,
              paidByUserId: input.paidBy,
              split: row.split,
              origin: "import",
              fingerprint: row.fingerprint,
              createdByUserId: viewer,
              createdAt: at,
              updatedAt: at,
            })
            .onConflictDoNothing({
              target: [expensesItems.paidByUserId, expensesItems.fingerprint],
            })
            .returning({ id: expensesItems.id })
            .all();
          created += inserted.length;
        }
        return ok({ created, skipped: input.rows.length - created, createdAt: at.getTime() });
      });
    },

    async addedBetween(viewer, from, to) {
      return read((tx) => {
        const a = access(tx, viewer);
        if (a.kind === "err") return a;
        const rows = tx
          .select({ id: expensesItems.id, month: expensesItems.month })
          .from(expensesItems)
          .where(
            and(
              eq(expensesItems.createdByUserId, viewer),
              gte(expensesItems.createdAt, new Date(from)),
              lt(expensesItems.createdAt, new Date(to)),
            ),
          )
          .orderBy(asc(expensesItems.createdAt), asc(expensesItems.id))
          .all();
        return ok(rows.map((r) => ({ id: parseExpenseId(r.id), month: parseMonth(r.month) })));
      });
    },

    async knownFingerprints(viewer, paidBy) {
      return read((tx) => {
        const a = access(tx, viewer);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, paidBy);
        if (problem !== null) return err(problem);
        const rows = tx
          .select({ fingerprint: expensesItems.fingerprint })
          .from(expensesItems)
          .where(and(eq(expensesItems.paidByUserId, paidBy), isNotNull(expensesItems.fingerprint)))
          .all();
        return ok(
          rows.flatMap((r) =>
            r.fingerprint === null ? [] : [v.parse(FingerprintSchema, r.fingerprint)],
          ),
        );
      });
    },

    async setSalary(viewer, month, amount) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const locked = lockedAmong(tx, [month]);
        if (locked !== null) return err(locked);
        tx.insert(expensesSalaries)
          .values({ userId: viewer, month, amount, updatedAt: at })
          .onConflictDoUpdate({
            target: [expensesSalaries.userId, expensesSalaries.month],
            set: { amount, updatedAt: at },
          })
          .run();
        return ok({ userId: viewer, month, amount });
      });
    },

    async settleMonth(viewer, month, expected) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const summary = summaryOf(tx, a.value.pair, month);
        const settleability = monthSettleability(summary, currentMonth(at));
        if (settleability.kind !== "settleable") {
          return err({ kind: "month_not_settleable", month, reason: settleability.kind });
        }
        if (!sameBalance(expected, settleability.balance)) {
          return err({ kind: "settlement_stale", expected, actual: settleability.balance });
        }
        return ok(insertSettlement(tx, viewer, summary, at));
      });
    },

    async settleAll(viewer, seen) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const ledger = computeLedger(
          a.value.pair,
          readLedgerExpenses(tx),
          readSalaries(tx),
          readClosed(tx),
          currentMonth(at),
        );
        const { settleable } = ledger;
        if (settleable.months.length === 0) return err({ kind: "nothing_to_settle" });
        if (!sameSettleable(seen, settleable)) {
          return err({
            kind: "settlement_stale",
            expected: seen.balance,
            actual: settleable.balance,
          });
        }
        return ok(
          ledger.months
            .filter((s) => settleable.months.includes(s.month))
            .map((s) => insertSettlement(tx, viewer, s, at)),
        );
      });
    },

    async unsettleMonth(viewer, month) {
      const at = now();
      return write((tx) => {
        const a = writeAccess(tx, viewer, at);
        if (a.kind === "err") return a;
        const pair = a.value.pair;
        return match(monthUnsettleability(statusOf(readClosed(tx), month), at))
          .with(
            { kind: "open" },
            (): Result<MonthSummary, ExpensesError> => err({ kind: "month_not_settled", month }),
          )
          .with(
            { kind: "archived" },
            (): Result<MonthSummary, ExpensesError> => err({ kind: "month_archived", month }),
          )
          .with({ kind: "unsettleable" }, (): Result<MonthSummary, ExpensesError> => {
            tx.delete(expensesSettlements).where(eq(expensesSettlements.month, month)).run();
            return ok(summaryOf(tx, pair, month));
          })
          .exhaustive();
      });
    },

    async purgeDue(at) {
      return write((tx) => {
        const due = tx
          .select({ month: expensesSettlements.month })
          .from(expensesSettlements)
          .where(and(isNull(expensesSettlements.purgedAt), lte(expensesSettlements.purgeAt, at)))
          .all()
          .map((r) => parseMonth(r.month))
          .sort(oldestFirst);
        for (const month of due) {
          tx.delete(expensesItems).where(eq(expensesItems.month, month)).run();
          tx.delete(expensesSalaries).where(eq(expensesSalaries.month, month)).run();
          tx.update(expensesSettlements)
            .set({ purgedAt: at })
            .where(eq(expensesSettlements.month, month))
            .run();
        }
        const latestArchived = tx
          .select({ month: expensesSettlements.month })
          .from(expensesSettlements)
          .where(isNotNull(expensesSettlements.purgedAt))
          .orderBy(desc(expensesSettlements.month))
          .limit(1)
          .all()[0];
        if (latestArchived === undefined) return ok({ months: due, salaryMonths: [] });
        const withExpenses = new Set(
          tx
            .selectDistinct({ month: expensesItems.month })
            .from(expensesItems)
            .where(lte(expensesItems.month, latestArchived.month))
            .all()
            .map((r) => r.month),
        );
        const untouchedSince = new Date(at.getTime() - SETTLEMENT_RETENTION_MS);
        const abandoned = tx
          .select({ userId: expensesSalaries.userId, month: expensesSalaries.month })
          .from(expensesSalaries)
          .where(
            and(
              lte(expensesSalaries.month, latestArchived.month),
              lte(expensesSalaries.updatedAt, untouchedSince),
            ),
          )
          .all()
          .filter((r) => !withExpenses.has(r.month));
        for (const r of abandoned) {
          tx.delete(expensesSalaries)
            .where(and(eq(expensesSalaries.userId, r.userId), eq(expensesSalaries.month, r.month)))
            .run();
        }
        const salaryMonths = [...new Set(abandoned.map((r) => r.month))]
          .map(parseMonth)
          .sort(oldestFirst);
        return ok({ months: due, salaryMonths });
      });
    },
  };
};
