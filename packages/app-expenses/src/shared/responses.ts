import { UserIdSchema } from "@hejmly/core/shared";
import * as v from "valibot";
import { DaySchema, MonthSchema } from "./calendar.ts";
import { FingerprintSchema } from "./fingerprint.ts";
import { ExpenseIdSchema, TransferIdSchema } from "./ids.ts";
import { SplitSchema } from "./validation.ts";

const Amount = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

const PartnerSchema = v.object({ id: UserIdSchema, name: v.string(), initial: v.string() });

const AuthorSchema = v.variant("kind", [
  v.object({ kind: v.literal("user"), id: UserIdSchema, name: v.string(), initial: v.string() }),
  v.object({ kind: v.literal("unknown"), name: v.string(), initial: v.string() }),
]);

export const ExpenseSchema = v.object({
  id: ExpenseIdSchema,
  date: DaySchema,
  description: v.string(),
  amount: Amount,
  paidBy: UserIdSchema,
  split: SplitSchema,
  origin: v.picklist(["manual", "import"]),
  createdBy: AuthorSchema,
  createdAt: v.number(),
  updatedAt: v.number(),
});

export const SalarySchema = v.object({ userId: UserIdSchema, month: MonthSchema, amount: Amount });

export const TransferSchema = v.object({
  id: TransferIdSchema,
  date: DaySchema,
  from: UserIdSchema,
  to: UserIdSchema,
  amount: Amount,
  createdBy: AuthorSchema,
  createdAt: v.number(),
});

const BalanceSchema = v.variant("kind", [
  v.object({ kind: v.literal("even") }),
  v.object({ kind: v.literal("owes"), from: UserIdSchema, to: UserIdSchema, amount: Amount }),
]);

const WeightsSchema = v.variant("kind", [
  v.object({ kind: v.literal("ready"), salaries: v.tuple([Amount, Amount]) }),
  v.object({ kind: v.literal("missing"), missing: v.array(UserIdSchema) }),
  v.object({ kind: v.literal("no_income") }),
]);

export const MonthSummarySchema = v.object({
  month: MonthSchema,
  total: Amount,
  equalTotal: Amount,
  incomeTotal: Amount,
  waitingTotal: Amount,
  outsideTotal: Amount,
  weights: WeightsSchema,
  balance: BalanceSchema,
});

const HouseholdEntries = {
  currency: v.pipe(v.string(), v.regex(/^[A-Z]{3}$/)),
  me: UserIdSchema,
  partners: v.tuple([PartnerSchema, PartnerSchema]),
};

export const OverviewResponseSchema = v.object({
  ...HouseholdEntries,
  ledger: v.object({
    balance: BalanceSchema,
    months: v.array(MonthSummarySchema),
    waitingMonths: v.array(MonthSchema),
    ignoredTransfers: v.number(),
  }),
  transfers: v.array(TransferSchema),
});

export const MonthResponseSchema = v.object({
  ...HouseholdEntries,
  summary: MonthSummarySchema,
  expenses: v.array(ExpenseSchema),
  salaries: v.array(SalarySchema),
  lastSalary: v.nullable(SalarySchema),
});

export const ExpenseEnvelopeSchema = v.object({ expense: ExpenseSchema });
export const TransferEnvelopeSchema = v.object({ transfer: TransferSchema });
export const SalaryEnvelopeSchema = v.object({ salary: SalarySchema });
export const ImportOutcomeSchema = v.object({ created: Amount, skipped: Amount });
export const KnownFingerprintsSchema = v.object({ fingerprints: v.array(FingerprintSchema) });
export const DeletedExpenseSchema = v.object({ id: ExpenseIdSchema });
export const DeletedTransferSchema = v.object({ id: TransferIdSchema });
export const ErrorResponseSchema = v.object({ kind: v.string(), message: v.optional(v.string()) });
