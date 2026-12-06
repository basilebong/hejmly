import type { UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import type { ExpenseId, TransferId } from "./ids.ts";

export type ExpensesError =
  | { kind: "not_a_pair"; members: number }
  | { kind: "not_a_partner" }
  | { kind: "household_changed" }
  | { kind: "currency_changed"; stored: string }
  | { kind: "partner_not_found"; id: UserId }
  | { kind: "expense_not_found"; id: ExpenseId }
  | { kind: "transfer_not_found"; id: TransferId }
  | { kind: "invalid_input"; message: string };

export const expensesErrorStatus = (e: ExpensesError): 400 | 403 | 404 | 409 =>
  match(e)
    .with({ kind: "not_a_pair" }, () => 409 as const)
    .with({ kind: "not_a_partner" }, () => 403 as const)
    .with({ kind: "household_changed" }, () => 409 as const)
    .with({ kind: "currency_changed" }, () => 409 as const)
    .with({ kind: "partner_not_found" }, () => 400 as const)
    .with({ kind: "expense_not_found" }, () => 404 as const)
    .with({ kind: "transfer_not_found" }, () => 404 as const)
    .with({ kind: "invalid_input" }, () => 400 as const)
    .exhaustive();
