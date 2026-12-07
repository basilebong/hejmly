import * as v from "valibot";

export const ID_MAX_LENGTH = 64;

export const ExpenseIdSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(ID_MAX_LENGTH),
  v.brand("ExpenseId"),
);
export type ExpenseId = v.InferOutput<typeof ExpenseIdSchema>;
export const parseExpenseId = (raw: unknown): ExpenseId => v.parse(ExpenseIdSchema, raw);

const PENDING_PREFIX = "tmp_";

export const pendingExpenseId = (key: string): ExpenseId =>
  parseExpenseId(`${PENDING_PREFIX}${key}`);

export const isPendingExpenseId = (id: ExpenseId): boolean => id.startsWith(PENDING_PREFIX);
