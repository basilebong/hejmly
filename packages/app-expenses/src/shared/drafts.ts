import { err, ok, type Result, type UserId } from "@hejmly/core/shared";
import * as v from "valibot";
import type { Split } from "./ledger.ts";
import { type MoneyError, type MoneyFormat, parseMoneyInput } from "./money.ts";
import { type CreateExpenseInput, DescriptionSchema, InputDaySchema } from "./validation.ts";

export type ExpenseDraft = {
  date: string;
  description: string;
  amount: string;
  paidBy: UserId | null;
  split: Split;
};

export type ExpenseDraftField = "date" | "description" | "amount" | "paidBy";
export type ExpenseDraftErrors = Partial<Record<ExpenseDraftField, string>>;

const assertNever = (x: never): never => {
  throw new Error(`Unexpected value: ${String(x)}`);
};

const moneyMessage = (error: MoneyError, format: MoneyFormat): string => {
  switch (error) {
    case "empty":
      return "Enter an amount";
    case "format":
      return `Enter an amount like 12${format.decimal}50`;
    case "precision":
      return format.digits === 0 ? "Use whole numbers" : `Use at most ${format.digits} decimals`;
    case "too_large":
      return "That amount is too large";
    default:
      return assertNever(error);
  }
};

const firstMessage = (issues: readonly v.BaseIssue<unknown>[]): string =>
  issues[0]?.message ?? "Invalid value";

const parseAmountDraft = (
  raw: string,
  format: MoneyFormat,
  { allowZero }: { allowZero: boolean },
): Result<number, string> => {
  const parsed = parseMoneyInput(raw, format);
  if (parsed.kind === "err") return err(moneyMessage(parsed.error, format));
  if (parsed.value < 0 || (!allowZero && parsed.value === 0)) {
    return err(allowZero ? "Enter 0 or more" : "Enter an amount above zero");
  }
  return ok(parsed.value);
};

export const parseExpenseDraft = (
  draft: ExpenseDraft,
  format: MoneyFormat,
): Result<CreateExpenseInput, ExpenseDraftErrors> => {
  const errors: ExpenseDraftErrors = {};
  const date = v.safeParse(InputDaySchema, draft.date);
  if (draft.date.trim() === "") errors.date = "Pick a date";
  else if (!date.success) errors.date = firstMessage(date.issues);
  const description = v.safeParse(DescriptionSchema, draft.description);
  if (!description.success) errors.description = firstMessage(description.issues);
  const amount = parseAmountDraft(draft.amount, format, { allowZero: false });
  if (amount.kind === "err") errors.amount = amount.error;
  if (draft.paidBy === null) errors.paidBy = "Choose who paid";

  if (
    !date.success ||
    !description.success ||
    amount.kind === "err" ||
    draft.paidBy === null ||
    Object.keys(errors).length > 0
  ) {
    return err(errors);
  }
  return ok({
    date: date.output,
    description: description.output,
    amount: amount.value,
    paidBy: draft.paidBy,
    split: draft.split,
  });
};

export const parseSalaryDraft = (raw: string, format: MoneyFormat): Result<number, string> => {
  if (raw.trim() === "") return err("Enter your salary");
  return parseAmountDraft(raw, format, { allowZero: true });
};

export const amountForInput = (minor: number, format: MoneyFormat): string => {
  if (format.digits === 0) return String(minor);
  const scale = 10 ** format.digits;
  const whole = Math.floor(minor / scale);
  const fraction = String(minor % scale).padStart(format.digits, "0");
  return `${whole}${format.decimal}${fraction}`;
};

export const decimalSeparatorFor = (locale?: string): "." | "," =>
  new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === "decimal")?.value === ","
    ? ","
    : ".";
