import { UserIdSchema } from "@hejmly/core/shared";
import * as v from "valibot";
import { DaySchema, MonthSchema } from "./calendar.ts";
import type { ExpensesError } from "./errors.ts";
import { FingerprintSchema } from "./fingerprint.ts";
import { ExpenseIdSchema } from "./ids.ts";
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

const BalanceSchema = v.variant("kind", [
  v.object({ kind: v.literal("even") }),
  v.object({ kind: v.literal("owes"), from: UserIdSchema, to: UserIdSchema, amount: Amount }),
]);

const Instant = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

const OpenStatusSchema = v.object({ kind: v.literal("open") });

const SettledStatusSchema = v.object({
  kind: v.literal("settled"),
  settledAt: Instant,
  purgeAt: Instant,
  settlement: BalanceSchema,
});

const ArchivedStatusSchema = v.object({
  kind: v.literal("archived"),
  settledAt: Instant,
  purgedAt: Instant,
  total: Amount,
  settlement: BalanceSchema,
});

export const MonthStatusSchema = v.variant("kind", [
  OpenStatusSchema,
  SettledStatusSchema,
  ArchivedStatusSchema,
]);

export const ArchivedMonthSchema = v.object({
  month: MonthSchema,
  settledAt: Instant,
  purgedAt: Instant,
  total: Amount,
  settlement: BalanceSchema,
});

const WeightsSchema = v.variant("kind", [
  v.object({ kind: v.literal("ready"), salaries: v.tuple([Amount, Amount]) }),
  v.object({ kind: v.literal("missing"), missing: v.array(UserIdSchema) }),
  v.object({ kind: v.literal("no_income") }),
]);

const SummaryEntries = {
  month: MonthSchema,
  total: Amount,
  equalTotal: Amount,
  incomeTotal: Amount,
  waitingTotal: Amount,
  outsideTotal: Amount,
  weights: WeightsSchema,
  balance: BalanceSchema,
};

export const MonthSummarySchema = v.object({ ...SummaryEntries, status: MonthStatusSchema });

const HouseholdEntries = {
  currency: v.pipe(v.string(), v.regex(/^[A-Z]{3}$/)),
  me: UserIdSchema,
  partners: v.tuple([PartnerSchema, PartnerSchema]),
};

export const OverviewResponseSchema = v.object({
  ...HouseholdEntries,
  currentMonth: MonthSchema,
  ledger: v.object({
    balance: BalanceSchema,
    months: v.array(MonthSummarySchema),
    waitingMonths: v.array(MonthSchema),
    settleable: v.object({ months: v.array(MonthSchema), balance: BalanceSchema }),
    archived: v.array(ArchivedMonthSchema),
  }),
});

export const MonthResponseSchema = v.union([
  v.object({
    ...HouseholdEntries,
    currentMonth: MonthSchema,
    summary: v.object({
      ...SummaryEntries,
      status: v.variant("kind", [OpenStatusSchema, SettledStatusSchema]),
    }),
    expenses: v.array(ExpenseSchema),
    salaries: v.array(SalarySchema),
    lastSalary: v.nullable(SalarySchema),
  }),
  v.object({
    ...HouseholdEntries,
    currentMonth: MonthSchema,
    summary: v.object({ ...SummaryEntries, status: ArchivedStatusSchema }),
    expenses: v.tuple([]),
    salaries: v.tuple([]),
    lastSalary: v.null(),
  }),
]);

export const ExpenseEnvelopeSchema = v.object({ expense: ExpenseSchema });
export const SettledMonthEnvelopeSchema = v.object({ summary: MonthSummarySchema });
export const SettledMonthsSchema = v.object({ months: v.array(MonthSummarySchema) });
export const SalaryEnvelopeSchema = v.object({ salary: SalarySchema });
export const ImportOutcomeSchema = v.object({ created: Amount, skipped: Amount });
export const KnownFingerprintsSchema = v.object({ fingerprints: v.array(FingerprintSchema) });
export const DeletedExpenseSchema = v.object({ id: ExpenseIdSchema });
export const ErrorResponseSchema = v.object({ kind: v.string(), message: v.optional(v.string()) });

export const ExpensesErrorSchema: v.GenericSchema<unknown, ExpensesError> = v.variant("kind", [
  v.object({ kind: v.literal("not_a_pair"), members: v.number() }),
  v.object({ kind: v.literal("not_a_partner") }),
  v.object({ kind: v.literal("household_changed") }),
  v.object({ kind: v.literal("currency_changed"), stored: v.string() }),
  v.object({ kind: v.literal("partner_not_found"), id: UserIdSchema }),
  v.object({ kind: v.literal("expense_not_found"), id: ExpenseIdSchema }),
  v.object({
    kind: v.literal("month_locked"),
    months: v.array(v.object({ month: MonthSchema, status: v.picklist(["settled", "archived"]) })),
  }),
  v.object({
    kind: v.literal("month_not_settleable"),
    month: MonthSchema,
    reason: v.picklist(["not_ended", "empty", "waiting", "settled", "archived"]),
  }),
  v.object({ kind: v.literal("nothing_to_settle") }),
  v.object({
    kind: v.literal("settlement_stale"),
    expected: BalanceSchema,
    actual: BalanceSchema,
  }),
  v.object({ kind: v.literal("month_not_settled"), month: MonthSchema }),
  v.object({ kind: v.literal("month_archived"), month: MonthSchema }),
  v.object({ kind: v.literal("invalid_input"), message: v.string() }),
]);
