import {
  type Balance,
  type CreateExpenseInput,
  DeletedExpenseSchema,
  ErrorResponseSchema,
  type Expense,
  ExpenseEnvelopeSchema,
  type ExpenseId,
  type ExpensesError,
  ExpensesErrorSchema,
  type ExpensesOverview,
  type Fingerprint,
  type ImportInput,
  type ImportOutcome,
  ImportOutcomeSchema,
  KnownFingerprintsSchema,
  type Month,
  type MonthDetail,
  MonthResponseSchema,
  type MonthSummary,
  OverviewResponseSchema,
  type Salary,
  SalaryEnvelopeSchema,
  SettledMonthEnvelopeSchema,
  SettledMonthsSchema,
  type UpdateExpenseInput,
} from "@hejmly/app-expenses/shared";
import type { UserId } from "@hejmly/core/shared";
import * as v from "valibot";

export class ExpensesApiError extends Error {
  readonly status: number;
  readonly kind: string | null;
  readonly detail: ExpensesError | null;

  constructor(
    status: number,
    kind: string | null,
    message: string,
    detail: ExpensesError | null = null,
  ) {
    super(message);
    this.name = "ExpensesApiError";
    this.status = status;
    this.kind = kind;
    this.detail = detail;
  }
}

const failure = async (res: Response): Promise<ExpensesApiError> => {
  const text = await res.text();
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const parsed = v.safeParse(ErrorResponseSchema, raw);
  const detail = v.safeParse(ExpensesErrorSchema, raw);
  return parsed.success
    ? new ExpensesApiError(
        res.status,
        parsed.output.kind,
        parsed.output.message ?? parsed.output.kind,
        detail.success ? detail.output : null,
      )
    : new ExpensesApiError(res.status, null, `HTTP ${res.status}`);
};

const parseJson = async <T>(res: Response, schema: v.GenericSchema<unknown, T>): Promise<T> => {
  if (!res.ok) throw await failure(res);
  const raw: unknown = await res.json();
  return v.parse(schema, raw);
};

const jsonInit = (method: string, body: unknown, idempotencyKey?: string): RequestInit => ({
  method,
  credentials: "include",
  headers:
    idempotencyKey === undefined
      ? { "content-type": "application/json" }
      : { "content-type": "application/json", "idempotency-key": idempotencyKey },
  body: JSON.stringify(body),
});

const BASE = "/api/expenses";
const itemPath = (id: ExpenseId): string => `${BASE}/items/${encodeURIComponent(id)}`;
const settlementPath = (month: Month): string =>
  `${BASE}/months/${encodeURIComponent(month)}/settlement`;

export const fetchOverview = async (): Promise<ExpensesOverview> => {
  const res = await fetch(`${BASE}/overview`, { credentials: "include" });
  const body = await parseJson(res, OverviewResponseSchema);
  return {
    ...body,
    ledger: {
      ...body.ledger,
      months: [...body.ledger.months],
      settleable: { ...body.ledger.settleable, months: [...body.ledger.settleable.months] },
      archived: [...body.ledger.archived],
    },
  };
};

export const fetchMonth = async (month: Month): Promise<MonthDetail> => {
  const res = await fetch(`${BASE}/months/${encodeURIComponent(month)}`, {
    credentials: "include",
  });
  const body = await parseJson(res, MonthResponseSchema);
  return { ...body, expenses: [...body.expenses], salaries: [...body.salaries] };
};

export const createExpense = async (
  input: CreateExpenseInput,
  idempotencyKey: string,
): Promise<Expense> => {
  const res = await fetch(`${BASE}/items`, jsonInit("POST", input, idempotencyKey));
  return (await parseJson(res, ExpenseEnvelopeSchema)).expense;
};

export const updateExpense = async (id: ExpenseId, input: UpdateExpenseInput): Promise<Expense> => {
  const res = await fetch(itemPath(id), jsonInit("PATCH", input));
  return (await parseJson(res, ExpenseEnvelopeSchema)).expense;
};

export const deleteExpense = async (id: ExpenseId): Promise<void> => {
  const res = await fetch(itemPath(id), { method: "DELETE", credentials: "include" });
  if (res.status === 404) return;
  const body = await parseJson(res, DeletedExpenseSchema);
  if (body.id !== id) throw new Error("delete: id mismatch");
};

export const fetchKnownFingerprints = async (paidBy: UserId): Promise<Fingerprint[]> => {
  const res = await fetch(`${BASE}/imports/fingerprints?paidBy=${encodeURIComponent(paidBy)}`, {
    credentials: "include",
  });
  return [...(await parseJson(res, KnownFingerprintsSchema)).fingerprints];
};

export const importRows = async (
  input: ImportInput,
  idempotencyKey: string,
): Promise<ImportOutcome> => {
  const res = await fetch(`${BASE}/imports`, jsonInit("POST", input, idempotencyKey));
  return parseJson(res, ImportOutcomeSchema);
};

export const setSalary = async (month: Month, amount: number): Promise<Salary> => {
  const res = await fetch(
    `${BASE}/salaries/${encodeURIComponent(month)}`,
    jsonInit("PUT", { amount }),
  );
  return (await parseJson(res, SalaryEnvelopeSchema)).salary;
};

export const settleMonth = async (month: Month, expected: Balance): Promise<MonthSummary> => {
  const res = await fetch(settlementPath(month), jsonInit("POST", { expected }));
  return (await parseJson(res, SettledMonthEnvelopeSchema)).summary;
};

export const unsettleMonth = async (month: Month): Promise<MonthSummary> => {
  const res = await fetch(settlementPath(month), { method: "DELETE", credentials: "include" });
  return (await parseJson(res, SettledMonthEnvelopeSchema)).summary;
};

export const settleAll = async (
  expected: Balance,
  months: readonly Month[],
): Promise<MonthSummary[]> => {
  const res = await fetch(`${BASE}/settlements`, jsonInit("POST", { expected, months }));
  return [...(await parseJson(res, SettledMonthsSchema)).months];
};
