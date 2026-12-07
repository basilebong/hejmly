import type { AuditRecorder, SessionVariables } from "@hejmly/core/server";
import { parseUserId, type UserId } from "@hejmly/core/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as v from "valibot";
import {
  CreateExpenseInputSchema,
  ExpenseIdSchema,
  type ExpensesError,
  expensesErrorStatus,
  ImportInputSchema,
  InputMonthSchema,
  PartnerIdSchema,
  SalaryInputSchema,
  SettleAllInputSchema,
  SettleInputSchema,
  UpdateExpenseInputSchema,
} from "../shared/index.ts";
import type { ExpensesAnnouncer } from "./announcer.ts";
import type { ExpensesService } from "./service.ts";

export const SMALL_BODY_LIMIT = 16 * 1024;
export const IMPORT_BODY_LIMIT = 1024 * 1024;

export type ExpensesDeps = {
  service: ExpensesService;
  audit: AuditRecorder;
  announcer: ExpensesAnnouncer;
};

type Env = { Variables: SessionVariables };

const tooLarge = (c: Context) => c.json({ kind: "too_large" }, 413);
const small = bodyLimit({ maxSize: SMALL_BODY_LIMIT, onError: tooLarge });
const large = bodyLimit({ maxSize: IMPORT_BODY_LIMIT, onError: tooLarge });

const invalidInput = (message = "Invalid input") => ({ kind: "invalid_input", message }) as const;

type Parsed<T> = { ok: true; value: T } | { ok: false };

const parseBody = async <S extends v.GenericSchema>(
  req: Request,
  schema: S,
): Promise<Parsed<v.InferOutput<S>>> => {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false };
  }
  const parsed = v.safeParse(schema, raw);
  return parsed.success ? { ok: true, value: parsed.output } : { ok: false };
};

const parseParam = <S extends v.GenericSchema>(
  schema: S,
  raw: string | undefined,
): v.InferOutput<S> | null => {
  const parsed = v.safeParse(schema, raw);
  return parsed.success ? parsed.output : null;
};

const viewerOf = (c: Context<Env>): UserId => parseUserId(c.get("user").id);

const fail = (c: Context<Env>, e: ExpensesError) => c.json(e, expensesErrorStatus(e));

const safely = async (label: string, p: Promise<void>): Promise<void> => {
  try {
    await p;
  } catch (e) {
    console.error(`expenses ${label} failed`, e);
  }
};

const inBackground = (label: string, p: Promise<void>): void => {
  void safely(label, p);
};

export const createExpensesRoutes = ({ service, audit, announcer }: ExpensesDeps) => {
  const record = async (
    userId: UserId,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> => {
    try {
      await audit.record({ userId, action: `expenses.${action}`, via: "web", metadata });
    } catch (e) {
      console.error("expenses audit failed", e);
    }
  };

  return new Hono<Env>()
    .use("*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
    })
    .get("/overview", async (c) => {
      const result = await service.overview(viewerOf(c));
      return result.kind === "err" ? fail(c, result.error) : c.json(result.value);
    })
    .get("/months/:month", async (c) => {
      const month = parseParam(InputMonthSchema, c.req.param("month"));
      if (month === null) return c.json(invalidInput("Invalid month"), 400);
      const result = await service.month(viewerOf(c), month);
      return result.kind === "err" ? fail(c, result.error) : c.json(result.value);
    })
    .post("/items", small, async (c) => {
      const parsed = await parseBody(c.req.raw, CreateExpenseInputSchema);
      if (!parsed.ok) return c.json(invalidInput(), 400);
      const viewer = viewerOf(c);
      const result = await service.createExpense(viewer, parsed.value);
      if (result.kind === "err") return fail(c, result.error);
      await record(viewer, "create_expense", { expenseId: result.value.id });
      await safely("announce", announcer.expensesAdded(viewer, result.value.createdAt));
      return c.json({ expense: result.value }, 201);
    })
    .patch("/items/:id", small, async (c) => {
      const id = parseParam(ExpenseIdSchema, c.req.param("id"));
      if (id === null) return c.json(invalidInput("Invalid expense id"), 400);
      const parsed = await parseBody(c.req.raw, UpdateExpenseInputSchema);
      if (!parsed.ok) return c.json(invalidInput(), 400);
      const viewer = viewerOf(c);
      const result = await service.updateExpense(viewer, id, parsed.value);
      if (result.kind === "err") return fail(c, result.error);
      await record(viewer, "update_expense", {
        expenseId: id,
        fields: Object.keys(parsed.value).sort(),
      });
      return c.json({ expense: result.value });
    })
    .delete("/items/:id", async (c) => {
      const id = parseParam(ExpenseIdSchema, c.req.param("id"));
      if (id === null) return c.json(invalidInput("Invalid expense id"), 400);
      const viewer = viewerOf(c);
      const result = await service.removeExpense(viewer, id);
      if (result.kind === "err") return fail(c, result.error);
      await record(viewer, "remove_expense", { expenseId: id });
      return c.json({ id: result.value.id });
    })
    .post("/imports", large, async (c) => {
      const parsed = await parseBody(c.req.raw, ImportInputSchema);
      if (!parsed.ok) return c.json(invalidInput(), 400);
      const viewer = viewerOf(c);
      const result = await service.importRows(viewer, parsed.value);
      if (result.kind === "err") return fail(c, result.error);
      const { created, skipped, createdAt } = result.value;
      await record(viewer, "import", { paidBy: parsed.value.paidBy, created, skipped });
      if (created > 0) await safely("announce", announcer.expensesAdded(viewer, createdAt));
      return c.json({ created, skipped }, 201);
    })
    .get("/imports/fingerprints", async (c) => {
      const paidBy = parseParam(PartnerIdSchema, c.req.query("paidBy"));
      if (paidBy === null) return c.json(invalidInput("Invalid payer"), 400);
      const result = await service.knownFingerprints(viewerOf(c), paidBy);
      return result.kind === "err" ? fail(c, result.error) : c.json({ fingerprints: result.value });
    })
    .put("/salaries/:month", small, async (c) => {
      const month = parseParam(InputMonthSchema, c.req.param("month"));
      if (month === null) return c.json(invalidInput("Invalid month"), 400);
      const parsed = await parseBody(c.req.raw, SalaryInputSchema);
      if (!parsed.ok) return c.json(invalidInput(), 400);
      const viewer = viewerOf(c);
      const result = await service.setSalary(viewer, month, parsed.value.amount);
      if (result.kind === "err") return fail(c, result.error);
      await record(viewer, "set_salary", { month });
      return c.json({ salary: result.value });
    })
    .post("/months/:month/settlement", small, async (c) => {
      const month = parseParam(InputMonthSchema, c.req.param("month"));
      if (month === null) return c.json(invalidInput("Invalid month"), 400);
      const parsed = await parseBody(c.req.raw, SettleInputSchema);
      if (!parsed.ok) return c.json(invalidInput(), 400);
      const viewer = viewerOf(c);
      const result = await service.settleMonth(viewer, month, parsed.value.expected);
      if (result.kind === "err") return fail(c, result.error);
      await record(viewer, "settle_month", { month });
      inBackground("announce", announcer.monthsSettled(viewer, [result.value]));
      return c.json({ summary: result.value }, 201);
    })
    .delete("/months/:month/settlement", async (c) => {
      const month = parseParam(InputMonthSchema, c.req.param("month"));
      if (month === null) return c.json(invalidInput("Invalid month"), 400);
      const viewer = viewerOf(c);
      const result = await service.unsettleMonth(viewer, month);
      if (result.kind === "err") return fail(c, result.error);
      await record(viewer, "unsettle_month", { month });
      inBackground("announce", announcer.monthReopened(viewer, month));
      return c.json({ summary: result.value });
    })
    .post("/settlements", small, async (c) => {
      const parsed = await parseBody(c.req.raw, SettleAllInputSchema);
      if (!parsed.ok) return c.json(invalidInput(), 400);
      const viewer = viewerOf(c);
      const result = await service.settleAll(viewer, {
        months: parsed.value.months,
        balance: parsed.value.expected,
      });
      if (result.kind === "err") return fail(c, result.error);
      const months = result.value.map((s) => s.month);
      await record(viewer, "settle_all", { months });
      inBackground("announce", announcer.monthsSettled(viewer, result.value));
      return c.json({ months: result.value }, 201);
    });
};

export type ExpensesRoutes = ReturnType<typeof createExpensesRoutes>;
