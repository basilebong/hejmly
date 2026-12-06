import type { Db } from "@hejmly/core/server";
import { and, desc, eq, isNotNull, lt } from "@hejmly/core/server/drizzle";
import { users } from "@hejmly/core/server/schema";
import { err, ok, parseUserId, type Result, type UserId } from "@hejmly/core/shared";
import { monotonicFactory } from "ulid";
import * as v from "valibot";
import {
  type CreateExpenseInput,
  type CreateTransferInput,
  computeLedger,
  type Expense,
  type ExpenseId,
  type ExpensesError,
  type ExpensesOverview,
  type Fingerprint,
  FingerprintSchema,
  type Household,
  type ImportInput,
  type ImportOutcome,
  type Month,
  type MonthDetail,
  monthOf,
  type Pair,
  parseExpenseId,
  parseMonth,
  parseTransferId,
  type Salary,
  SplitSchema,
  summarizeMonth,
  type Transfer,
  type TransferId,
  type UpdateExpenseInput,
} from "../shared/index.ts";
import {
  type ExpenseInsert,
  expensesHousehold,
  expensesItems,
  expensesSalaries,
  expensesTransfers,
} from "./schema.ts";
import { rowToExpense, rowToSalary, rowToTransfer, toPartner } from "./serialize.ts";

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
  importRows(viewer: UserId, input: ImportInput): Promise<Result<ImportOutcome, ExpensesError>>;
  knownFingerprints(viewer: UserId, paidBy: UserId): Promise<Result<Fingerprint[], ExpensesError>>;
  setSalary(viewer: UserId, month: Month, amount: number): Promise<Result<Salary, ExpensesError>>;
  createTransfer(
    viewer: UserId,
    input: CreateTransferInput,
  ): Promise<Result<Transfer, ExpensesError>>;
  removeTransfer(
    viewer: UserId,
    id: TransferId,
  ): Promise<Result<{ id: TransferId }, ExpensesError>>;
};

export type ExpensesServiceOptions = {
  isMember: (email: string | null) => boolean;
  currency: string;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | Tx;

type Access = { pair: Pair; household: Household };

const authorColumns = { id: users.id, name: users.name } as const;

const byId = (a: { id: string }, b: { id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const createExpensesService = (
  db: Db,
  { isMember, currency }: ExpensesServiceOptions,
): ExpensesService => {
  const nextId = monotonicFactory();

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

  const writeAccess = (tx: Tx, viewer: UserId): Result<Access, ExpensesError> => {
    const a = access(tx, viewer);
    if (a.kind === "err") return a;
    tx.insert(expensesHousehold)
      .values({
        slot: 1,
        firstUserId: a.value.pair[0],
        secondUserId: a.value.pair[1],
        currency,
        createdAt: new Date(),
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

  const readTransfer = (reader: Reader, id: TransferId): Transfer | null => {
    const row = reader
      .select({ transfer: expensesTransfers, author: authorColumns })
      .from(expensesTransfers)
      .leftJoin(users, eq(users.id, expensesTransfers.createdByUserId))
      .where(eq(expensesTransfers.id, id))
      .limit(1)
      .all()[0];
    return row === undefined ? null : rowToTransfer(row.transfer, row.author);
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
      return read((tx) => {
        const a = access(tx, viewer);
        if (a.kind === "err") return a;
        const expenses = tx
          .select({
            amount: expensesItems.amount,
            paidBy: expensesItems.paidByUserId,
            split: expensesItems.split,
            month: expensesItems.month,
          })
          .from(expensesItems)
          .all()
          .map((r) => ({
            amount: r.amount,
            paidBy: parseUserId(r.paidBy),
            split: v.parse(SplitSchema, r.split),
            month: parseMonth(r.month),
          }));
        const transfers = tx
          .select({ transfer: expensesTransfers, author: authorColumns })
          .from(expensesTransfers)
          .leftJoin(users, eq(users.id, expensesTransfers.createdByUserId))
          .orderBy(desc(expensesTransfers.date), desc(expensesTransfers.createdAt))
          .all()
          .map((r) => rowToTransfer(r.transfer, r.author));
        const ledger = computeLedger(a.value.pair, expenses, readSalaries(tx), transfers);
        return ok({ ...a.value.household, ledger, transfers });
      });
    },

    async month(viewer, month) {
      return read((tx) => {
        const a = access(tx, viewer);
        if (a.kind === "err") return a;
        const expenses = tx
          .select({ expense: expensesItems, author: authorColumns })
          .from(expensesItems)
          .leftJoin(users, eq(users.id, expensesItems.createdByUserId))
          .where(eq(expensesItems.month, month))
          .orderBy(desc(expensesItems.date), desc(expensesItems.createdAt), desc(expensesItems.id))
          .all()
          .map((r) => rowToExpense(r.expense, r.author));
        const salaries = readSalaries(tx).filter((s) => s.month === month);
        const last = tx
          .select({
            userId: expensesSalaries.userId,
            month: expensesSalaries.month,
            amount: expensesSalaries.amount,
          })
          .from(expensesSalaries)
          .where(and(eq(expensesSalaries.userId, viewer), lt(expensesSalaries.month, month)))
          .orderBy(desc(expensesSalaries.month))
          .limit(1)
          .all()[0];
        const summary = summarizeMonth(
          month,
          a.value.pair,
          expenses.map((e) => ({ ...e, month })),
          salaries,
        );
        return ok({
          ...a.value.household,
          summary,
          expenses,
          salaries,
          lastSalary: last === undefined ? null : rowToSalary(last),
        });
      });
    },

    async createExpense(viewer, input) {
      const id = parseExpenseId(nextId());
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.paidBy);
        if (problem !== null) return err(problem);
        const now = new Date();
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
            createdAt: now,
            updatedAt: now,
          })
          .run();
        const created = readExpense(tx, id);
        return created === null ? err({ kind: "expense_not_found", id }) : ok(created);
      });
    },

    async updateExpense(viewer, id, input) {
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.paidBy);
        if (problem !== null) return err(problem);
        const current = readExpense(tx, id);
        if (current === null) return err({ kind: "expense_not_found", id });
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
        const patch: Partial<ExpenseInsert> & { updatedAt: Date } = { updatedAt: new Date() };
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
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const removed = tx
          .delete(expensesItems)
          .where(eq(expensesItems.id, id))
          .returning({ id: expensesItems.id })
          .all();
        return removed.length === 0 ? err({ kind: "expense_not_found", id }) : ok({ id });
      });
    },

    async importRows(viewer, input) {
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.paidBy);
        if (problem !== null) return err(problem);
        const now = new Date();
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
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing({
              target: [expensesItems.paidByUserId, expensesItems.fingerprint],
            })
            .returning({ id: expensesItems.id })
            .all();
          created += inserted.length;
        }
        return ok({ created, skipped: input.rows.length - created });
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
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const updatedAt = new Date();
        tx.insert(expensesSalaries)
          .values({ userId: viewer, month, amount, updatedAt })
          .onConflictDoUpdate({
            target: [expensesSalaries.userId, expensesSalaries.month],
            set: { amount, updatedAt },
          })
          .run();
        return ok({ userId: viewer, month, amount });
      });
    },

    async createTransfer(viewer, input) {
      const id = parseTransferId(nextId());
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const problem = partnerProblem(a.value.pair, input.from, input.to);
        if (problem !== null) return err(problem);
        tx.insert(expensesTransfers)
          .values({
            id,
            date: input.date,
            fromUserId: input.from,
            toUserId: input.to,
            amount: input.amount,
            createdByUserId: viewer,
            createdAt: new Date(),
          })
          .run();
        const created = readTransfer(tx, id);
        return created === null ? err({ kind: "transfer_not_found", id }) : ok(created);
      });
    },

    async removeTransfer(viewer, id) {
      return write((tx) => {
        const a = writeAccess(tx, viewer);
        if (a.kind === "err") return a;
        const removed = tx
          .delete(expensesTransfers)
          .where(eq(expensesTransfers.id, id))
          .returning({ id: expensesTransfers.id })
          .all();
        return removed.length === 0 ? err({ kind: "transfer_not_found", id }) : ok({ id });
      });
    },
  };
};
