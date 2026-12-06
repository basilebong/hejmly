import type { UserId } from "@hejmly/core/shared";
import type { Day, Month } from "./calendar.ts";
import type { ExpenseId, TransferId } from "./ids.ts";
import type { Ledger, MonthSummary, Split } from "./ledger.ts";

export type Partner = { id: UserId; name: string; initial: string };

export type Author =
  | { kind: "user"; id: UserId; name: string; initial: string }
  | { kind: "unknown"; name: string; initial: string };

export type ExpenseOrigin = "manual" | "import";

export type Expense = {
  id: ExpenseId;
  date: Day;
  description: string;
  amount: number;
  paidBy: UserId;
  split: Split;
  origin: ExpenseOrigin;
  createdBy: Author;
  createdAt: number;
  updatedAt: number;
};

export type Salary = { userId: UserId; month: Month; amount: number };

export type Transfer = {
  id: TransferId;
  date: Day;
  from: UserId;
  to: UserId;
  amount: number;
  createdBy: Author;
  createdAt: number;
};

export type Household = {
  currency: string;
  me: UserId;
  partners: readonly [Partner, Partner];
};

export type ExpensesOverview = Household & { ledger: Ledger; transfers: Transfer[] };

export type MonthDetail = Household & {
  summary: MonthSummary;
  expenses: Expense[];
  salaries: Salary[];
  lastSalary: Salary | null;
};

export type ImportOutcome = { created: number; skipped: number };
