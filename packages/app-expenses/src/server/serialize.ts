import { parseUserId } from "@hejmly/core/shared";
import * as v from "valibot";
import {
  type Author,
  type Balance,
  type ClosedMonth,
  type Expense,
  type ExpenseOrigin,
  type Partner,
  parseDay,
  parseExpenseId,
  parseMonth,
  type Salary,
  SplitSchema,
} from "../shared/index.ts";
import type { ExpenseRow, SalaryRow, SettlementRow } from "./schema.ts";

export type PersonRow = { id: string; name: string | null } | null;

const initialOf = (name: string): string => {
  const first = [...name.trim()][0];
  return first === undefined ? "·" : first.toLocaleUpperCase();
};

const displayName = (name: string | null): string => {
  const trimmed = (name ?? "").trim();
  return trimmed.length === 0 ? "Member" : trimmed;
};

export const toPartner = (row: { id: string; name: string | null }): Partner => {
  const name = displayName(row.name);
  return { id: parseUserId(row.id), name, initial: initialOf(name) };
};

export const toAuthor = (row: PersonRow): Author => {
  if (row === null) return { kind: "unknown", name: "Former member", initial: "·" };
  return { kind: "user", ...toPartner(row) };
};

const OriginSchema = v.picklist(["manual", "import"]);
const parseOrigin = (raw: string): ExpenseOrigin => v.parse(OriginSchema, raw);

export const rowToExpense = (row: ExpenseRow, author: PersonRow): Expense => ({
  id: parseExpenseId(row.id),
  date: parseDay(row.date),
  description: row.description,
  amount: row.amount,
  paidBy: parseUserId(row.paidByUserId),
  split: v.parse(SplitSchema, row.split),
  origin: parseOrigin(row.origin),
  createdBy: toAuthor(author),
  createdAt: row.createdAt.getTime(),
  updatedAt: row.updatedAt.getTime(),
});

export const rowToSalary = (row: Pick<SalaryRow, "userId" | "month" | "amount">): Salary => ({
  userId: parseUserId(row.userId),
  month: parseMonth(row.month),
  amount: row.amount,
});

const settlementOf = (row: SettlementRow): Balance =>
  row.amount === 0 || row.fromUserId === null || row.toUserId === null
    ? { kind: "even" }
    : {
        kind: "owes",
        from: parseUserId(row.fromUserId),
        to: parseUserId(row.toUserId),
        amount: row.amount,
      };

export const rowToClosedMonth = (row: SettlementRow): ClosedMonth => {
  const month = parseMonth(row.month);
  const settledAt = row.settledAt.getTime();
  const settlement = settlementOf(row);
  return row.purgedAt === null
    ? {
        month,
        status: { kind: "settled", settledAt, purgeAt: row.purgeAt.getTime(), settlement },
      }
    : {
        month,
        status: {
          kind: "archived",
          settledAt,
          purgedAt: row.purgedAt.getTime(),
          total: row.total,
          settlement,
        },
      };
};
