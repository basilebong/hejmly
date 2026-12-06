import {
  type CreateExpenseInput,
  type CreateTransferInput,
  DeletedExpenseSchema,
  DeletedTransferSchema,
  ErrorResponseSchema,
  type Expense,
  ExpenseEnvelopeSchema,
  type ExpenseId,
  type ExpensesOverview,
  type Fingerprint,
  type ImportInput,
  type ImportOutcome,
  ImportOutcomeSchema,
  KnownFingerprintsSchema,
  type Month,
  type MonthDetail,
  MonthResponseSchema,
  OverviewResponseSchema,
  type Salary,
  SalaryEnvelopeSchema,
  type Transfer,
  TransferEnvelopeSchema,
  type TransferId,
  type UpdateExpenseInput,
} from "@hejmly/app-expenses/shared";
import type { UserId } from "@hejmly/core/shared";
import * as v from "valibot";

export class ExpensesApiError extends Error {
  readonly status: number;
  readonly kind: string | null;

  constructor(status: number, kind: string | null, message: string) {
    super(message);
    this.name = "ExpensesApiError";
    this.status = status;
    this.kind = kind;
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
  return parsed.success
    ? new ExpensesApiError(
        res.status,
        parsed.output.kind,
        parsed.output.message ?? parsed.output.kind,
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
const transferPath = (id: TransferId): string => `${BASE}/transfers/${encodeURIComponent(id)}`;

export const fetchOverview = async (): Promise<ExpensesOverview> => {
  const res = await fetch(`${BASE}/overview`, { credentials: "include" });
  const body = await parseJson(res, OverviewResponseSchema);
  return {
    ...body,
    ledger: { ...body.ledger, months: [...body.ledger.months] },
    transfers: [...body.transfers],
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

export const createTransfer = async (
  input: CreateTransferInput,
  idempotencyKey: string,
): Promise<Transfer> => {
  const res = await fetch(`${BASE}/transfers`, jsonInit("POST", input, idempotencyKey));
  return (await parseJson(res, TransferEnvelopeSchema)).transfer;
};

export const deleteTransfer = async (id: TransferId): Promise<void> => {
  const res = await fetch(transferPath(id), { method: "DELETE", credentials: "include" });
  if (res.status === 404) return;
  const body = await parseJson(res, DeletedTransferSchema);
  if (body.id !== id) throw new Error("delete: id mismatch");
};
