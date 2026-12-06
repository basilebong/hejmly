import { parseUserId } from "@hejmly/core/shared";
import * as v from "valibot";
import {
  type Author,
  type Expense,
  type ExpenseOrigin,
  type Partner,
  parseDay,
  parseExpenseId,
  parseMonth,
  parseTransferId,
  type Salary,
  SplitSchema,
  type Transfer,
} from "../shared/index.ts";
import type { ExpenseRow, SalaryRow, TransferRow } from "./schema.ts";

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

export const rowToTransfer = (row: TransferRow, author: PersonRow): Transfer => ({
  id: parseTransferId(row.id),
  date: parseDay(row.date),
  from: parseUserId(row.fromUserId),
  to: parseUserId(row.toUserId),
  amount: row.amount,
  createdBy: toAuthor(author),
  createdAt: row.createdAt.getTime(),
});
