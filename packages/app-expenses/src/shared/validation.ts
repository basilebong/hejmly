import { UserIdSchema } from "@hejmly/core/shared";
import * as v from "valibot";
import { DaySchema, MonthSchema } from "./calendar.ts";
import { FingerprintSchema } from "./fingerprint.ts";
import { ID_MAX_LENGTH } from "./ids.ts";
import { SPLITS } from "./ledger.ts";
import { MinorSchema, PositiveMinorSchema } from "./money.ts";
import { cleanText, DESCRIPTION_MAX } from "./text.ts";

export const MAX_IMPORT_ROWS = 500;
const RAW_TEXT_MAX = 1000;

export const DescriptionSchema = v.pipe(
  v.string(),
  v.maxLength(RAW_TEXT_MAX, "Description is too long"),
  v.transform(cleanText),
  v.minLength(1, "Add a description"),
  v.maxLength(DESCRIPTION_MAX, "Description is too long"),
);

export const InputDaySchema = v.pipe(
  DaySchema,
  v.check((day) => day >= "2000-01-01" && day <= "2099-12-31", "Pick a date between 2000 and 2099"),
);

export const InputMonthSchema = v.pipe(
  MonthSchema,
  v.check(
    (month) => month >= "2000-01" && month <= "2099-12",
    "Pick a month between 2000 and 2099",
  ),
);

export const SplitSchema = v.picklist(SPLITS);

export const PartnerIdSchema = v.pipe(v.string(), v.maxLength(ID_MAX_LENGTH), UserIdSchema);

export const CreateExpenseInputSchema = v.object({
  date: InputDaySchema,
  description: DescriptionSchema,
  amount: PositiveMinorSchema,
  paidBy: PartnerIdSchema,
  split: SplitSchema,
});
export type CreateExpenseInput = v.InferOutput<typeof CreateExpenseInputSchema>;

export const EXPENSE_PATCH_EMPTY = "Change at least one field";

export const UpdateExpenseInputSchema = v.pipe(
  v.partial(CreateExpenseInputSchema),
  v.check((input) => Object.values(input).some((x) => x !== undefined), EXPENSE_PATCH_EMPTY),
);
export type UpdateExpenseInput = v.InferOutput<typeof UpdateExpenseInputSchema>;

export const ImportRowSchema = v.object({
  date: InputDaySchema,
  description: DescriptionSchema,
  amount: PositiveMinorSchema,
  split: SplitSchema,
  fingerprint: FingerprintSchema,
});
export type ImportRow = v.InferOutput<typeof ImportRowSchema>;

export const ImportInputSchema = v.object({
  paidBy: PartnerIdSchema,
  rows: v.pipe(
    v.array(ImportRowSchema),
    v.minLength(1, "Select at least one row"),
    v.maxLength(MAX_IMPORT_ROWS, `Import at most ${MAX_IMPORT_ROWS} rows at a time`),
    v.check(
      (rows) => new Set(rows.map((r) => r.fingerprint)).size === rows.length,
      "Each row can only be imported once",
    ),
  ),
});
export type ImportInput = v.InferOutput<typeof ImportInputSchema>;

export const SalaryInputSchema = v.object({ amount: MinorSchema });
export type SalaryInput = v.InferOutput<typeof SalaryInputSchema>;

export const BalanceInputSchema = v.variant("kind", [
  v.object({ kind: v.literal("even") }),
  v.pipe(
    v.object({
      kind: v.literal("owes"),
      from: PartnerIdSchema,
      to: PartnerIdSchema,
      amount: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    }),
    v.check((b) => b.from !== b.to, "A balance is owed by one partner to the other"),
  ),
]);

export const SettleInputSchema = v.object({ expected: BalanceInputSchema });
export type SettleInput = v.InferOutput<typeof SettleInputSchema>;

const MAX_SETTLE_MONTHS = 100 * 12;

export const SettleAllInputSchema = v.object({
  expected: BalanceInputSchema,
  months: v.pipe(
    v.array(InputMonthSchema),
    v.minLength(1, "Pick at least one month"),
    v.maxLength(MAX_SETTLE_MONTHS),
  ),
});
export type SettleAllInput = v.InferOutput<typeof SettleAllInputSchema>;
