import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import type { Month } from "./calendar.ts";
import type { ExpenseId } from "./ids.ts";
import type { Balance, MonthLock, UnsettleableReason } from "./ledger.ts";

export type LockedMonth = { month: Month; status: MonthLock };

export type ExpensesError =
  | { kind: "not_a_pair"; members: number }
  | { kind: "not_a_partner" }
  | { kind: "household_changed" }
  | { kind: "currency_changed"; stored: string }
  | { kind: "partner_not_found"; id: UserId }
  | { kind: "expense_not_found"; id: ExpenseId }
  | { kind: "month_locked"; months: LockedMonth[] }
  | { kind: "month_not_settleable"; month: Month; reason: UnsettleableReason }
  | { kind: "nothing_to_settle" }
  | { kind: "settlement_stale"; expected: Balance; actual: Balance }
  | { kind: "month_not_settled"; month: Month }
  | { kind: "month_archived"; month: Month }
  | { kind: "invalid_input"; message: string };

export const expensesErrorStatus = (e: ExpensesError): 400 | 403 | 404 | 409 =>
  match(e)
    .with({ kind: "not_a_pair" }, () => 409 as const)
    .with({ kind: "not_a_partner" }, () => 403 as const)
    .with({ kind: "household_changed" }, () => 409 as const)
    .with({ kind: "currency_changed" }, () => 409 as const)
    .with({ kind: "partner_not_found" }, () => 400 as const)
    .with({ kind: "expense_not_found" }, () => 404 as const)
    .with({ kind: "month_locked" }, () => 409 as const)
    .with({ kind: "month_not_settleable" }, () => 409 as const)
    .with({ kind: "nothing_to_settle" }, () => 409 as const)
    .with({ kind: "settlement_stale" }, () => 409 as const)
    .with({ kind: "month_not_settled" }, () => 409 as const)
    .with({ kind: "month_archived" }, () => 409 as const)
    .with({ kind: "invalid_input" }, () => 400 as const)
    .exhaustive();
