import { UserIdSchema } from "@hejmly/core/shared";
import * as v from "valibot";
import { DaySchema } from "./calendar.ts";
import { FingerprintSchema } from "./fingerprint.ts";
import { ID_MAX_LENGTH } from "./ids.ts";
import { SPLITS } from "./ledger.ts";
import { MinorSchema, PositiveMinorSchema } from "./money.ts";
import { cleanText, DESCRIPTION_MAX } from "./text.ts";

export const MAX_IMPORT_ROWS = 500;
export const MAX_FINGERPRINT_LOOKUP = 5000;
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

export const FingerprintLookupInputSchema = v.object({
  paidBy: PartnerIdSchema,
  fingerprints: v.pipe(
    v.array(FingerprintSchema),
    v.minLength(1),
    v.maxLength(MAX_FINGERPRINT_LOOKUP),
  ),
});
export type FingerprintLookupInput = v.InferOutput<typeof FingerprintLookupInputSchema>;

export const SalaryInputSchema = v.object({ amount: MinorSchema });
export type SalaryInput = v.InferOutput<typeof SalaryInputSchema>;

export const CreateTransferInputSchema = v.pipe(
  v.object({
    date: InputDaySchema,
    from: PartnerIdSchema,
    to: PartnerIdSchema,
    amount: PositiveMinorSchema,
  }),
  v.check((t) => t.from !== t.to, "A transfer goes from one partner to the other"),
);
export type CreateTransferInput = v.InferOutput<typeof CreateTransferInputSchema>;
