import { describe, expect, test } from "bun:test";
import {
  type Auth,
  createAuditRecorder,
  createRequireSession,
  type Db,
  type SessionVariables,
} from "@hejmly/core/server";
import { googleProvisioningSource, withTestAuth } from "@hejmly/core/server/test";
import { Hono } from "hono";
import * as v from "valibot";
import {
  ExpenseEnvelopeSchema,
  ImportOutcomeSchema,
  KnownFingerprintsSchema,
  MonthResponseSchema,
  OverviewResponseSchema,
  SalaryEnvelopeSchema,
  SettledMonthEnvelopeSchema,
  SettledMonthsSchema,
} from "../shared/index.ts";
import type { ExpensesAnnouncer } from "./announcer.ts";
import { createExpensesRoutes } from "./routes.ts";
import { createExpensesService } from "./service.ts";

const BASILE_EMAIL = "basile@example.com";
const ANNA_EMAIL = "anna@example.com";
const FP = "a".repeat(64);
const NOW = new Date("2026-12-10T12:00:00Z");

type Person = { userId: string; cookie: string };

type Announced =
  | { kind: "added"; by: string; at: number }
  | { kind: "settled"; by: string; months: string[] }
  | { kind: "reopened"; by: string; month: string };

type Ctx = {
  app: Hono<{ Variables: SessionVariables }>;
  db: Db;
  basile: Person;
  anna: Person;
  announced: Announced[];
};

type AnnouncerMode = "records" | "fails" | "hangs";

const recordingAnnouncer = (mode: AnnouncerMode) => {
  const announced: Announced[] = [];
  const note = async (entry: Announced): Promise<void> => {
    if (mode === "fails") throw new Error("push is down");
    announced.push(entry);
    if (mode === "hangs" && entry.kind !== "added") await new Promise(() => {});
  };
  const announcer: ExpensesAnnouncer = {
    expensesAdded: (by, at) => note({ kind: "added", by, at }),
    monthsSettled: (by, settled) =>
      note({ kind: "settled", by, months: settled.map((s) => s.month) }),
    monthReopened: (by, month) => note({ kind: "reopened", by, month }),
    async close() {},
  };
  return { announcer, announced };
};

const signIn = async (
  auth: Auth,
  sign: (token: string) => Promise<string>,
  who: { name: string; email: string },
): Promise<Person> => {
  const ctx = await auth.$context;
  const user = await ctx.internalAdapter.createUser(who, googleProvisioningSource);
  const session = await ctx.internalAdapter.createSession(user.id);
  return { userId: user.id, cookie: `Hejmly.session_token=${await sign(session.token)}` };
};

const withExpenses = async (
  fn: (ctx: Ctx) => Promise<void>,
  { announcer: mode = "records" }: { announcer?: AnnouncerMode } = {},
): Promise<void> => {
  await withTestAuth(
    { allowedEmails: `${BASILE_EMAIL},${ANNA_EMAIL}` },
    async ({ auth, membership, db, signSessionCookie }) => {
      const basile = await signIn(auth, signSessionCookie, { name: "Basile", email: BASILE_EMAIL });
      const anna = await signIn(auth, signSessionCookie, { name: "Anna", email: ANNA_EMAIL });
      const service = createExpensesService(db, {
        isMember: membership.allowsEmail,
        currency: "CHF",
        timeZone: "Europe/Zurich",
        now: () => NOW,
      });
      const { announcer, announced } = recordingAnnouncer(mode);
      const app = new Hono<{ Variables: SessionVariables }>()
        .use("/api/*", createRequireSession(auth, membership))
        .route(
          "/api/expenses",
          createExpensesRoutes({ service, audit: createAuditRecorder(db), announcer }),
        );
      await fn({ app, db, basile, anna, announced });
    },
  );
};

const send = (
  app: Ctx["app"],
  path: string,
  init: { method?: string; cookie?: string; body?: unknown; raw?: string } = {},
) =>
  app.request(`/api/expenses${path}`, {
    method: init.method ?? "GET",
    headers: {
      "content-type": "application/json",
      ...(init.cookie === undefined ? {} : { cookie: init.cookie }),
    },
    ...(init.raw !== undefined
      ? { body: init.raw }
      : init.body === undefined
        ? {}
        : { body: JSON.stringify(init.body) }),
  });

const json = async (res: Response): Promise<unknown> => res.json();

const IdBody = v.object({ id: v.string() });
const ExpenseBody = v.object({
  expense: v.object({ id: v.string(), month: v.optional(v.string()) }),
});

const expenseBody = (paidBy: string) => ({
  date: "2026-11-03",
  description: "Sofa",
  amount: 120000,
  paidBy,
  split: "equal",
});

const auditActions = (db: Db): string[] =>
  db.$client
    .query<{ action: string }, []>("SELECT action FROM audit_log ORDER BY created_at, rowid")
    .all()
    .map((r) => r.action);

describe("responses match the client's schemas", () => {
  test("every success body parses with the shared response schemas", async () => {
    await withExpenses(async ({ app, basile, anna }) => {
      const ok = async <S extends v.GenericSchema>(
        res: Response | Promise<Response>,
        schema: S,
      ) => {
        const r = await res;
        expect(r.ok).toBe(true);
        return v.parse(schema, await r.json());
      };
      await ok(
        send(app, "/items", {
          method: "POST",
          cookie: basile.cookie,
          body: expenseBody(anna.userId),
        }),
        ExpenseEnvelopeSchema,
      );
      await ok(
        send(app, "/items", {
          method: "POST",
          cookie: basile.cookie,
          body: { ...expenseBody(anna.userId), split: "income" },
        }),
        ExpenseEnvelopeSchema,
      );
      await ok(
        send(app, "/salaries/2026-11", {
          method: "PUT",
          cookie: basile.cookie,
          body: { amount: 5 },
        }),
        SalaryEnvelopeSchema,
      );
      await ok(
        send(app, "/imports", {
          method: "POST",
          cookie: basile.cookie,
          body: {
            paidBy: basile.userId,
            rows: [
              {
                date: "2026-10-05",
                description: "Coop",
                amount: 5,
                split: "equal",
                fingerprint: FP,
              },
            ],
          },
        }),
        ImportOutcomeSchema,
      );
      await ok(
        send(app, `/imports/fingerprints?paidBy=${basile.userId}`, { cookie: basile.cookie }),
        KnownFingerprintsSchema,
      );
      const overview = await ok(
        send(app, "/overview", { cookie: basile.cookie }),
        OverviewResponseSchema,
      );
      expect(overview.ledger.waitingMonths).toHaveLength(1);
      const month = await ok(
        send(app, "/months/2026-11", { cookie: anna.cookie }),
        MonthResponseSchema,
      );
      expect(month.expenses).toHaveLength(2);
      expect(month.summary.weights.kind).toBe("missing");
      await ok(
        send(app, "/months/2026-10/settlement", {
          method: "POST",
          cookie: basile.cookie,
          body: {
            expected: { kind: "owes", from: anna.userId, to: basile.userId, amount: 2 },
          },
        }),
        SettledMonthEnvelopeSchema,
      );
      const settledOverview = await ok(
        send(app, "/overview", { cookie: basile.cookie }),
        OverviewResponseSchema,
      );
      expect(settledOverview.ledger.months.map((m) => m.status.kind)).toEqual(["open", "settled"]);
      await ok(
        send(app, "/months/2026-10/settlement", { method: "DELETE", cookie: basile.cookie }),
        SettledMonthEnvelopeSchema,
      );
      await ok(
        send(app, "/settlements", {
          method: "POST",
          cookie: basile.cookie,
          body: {
            expected: { kind: "owes", from: anna.userId, to: basile.userId, amount: 2 },
            months: ["2026-10"],
          },
        }),
        SettledMonthsSchema,
      );
    });
  });
});

describe("auth", () => {
  test("every endpoint needs a session", async () => {
    await withExpenses(async ({ app }) => {
      for (const [method, path] of [
        ["GET", "/overview"],
        ["GET", "/months/2026-11"],
        ["POST", "/items"],
        ["PATCH", "/items/x"],
        ["DELETE", "/items/x"],
        ["POST", "/imports"],
        ["GET", "/imports/fingerprints?paidBy=u1"],
        ["PUT", "/salaries/2026-11"],
        ["POST", "/months/2026-11/settlement"],
        ["DELETE", "/months/2026-11/settlement"],
        ["POST", "/settlements"],
      ] as const) {
        expect((await send(app, path, { method })).status).toBe(401);
      }
    });
  });
});

describe("caching", () => {
  test("salaries and bank lines are never kept in a browser or proxy cache", async () => {
    await withExpenses(async ({ app, basile }) => {
      for (const path of [
        "/overview",
        "/months/2026-11",
        "/months/bad",
        "/imports/fingerprints?paidBy=x",
      ]) {
        const res = await send(app, path, { cookie: basile.cookie });
        expect(res.headers.get("cache-control")).toBe("no-store");
      }
    });
  });
});

describe("items", () => {
  test("create → 201, shows in the month and the overview, and is audited", async () => {
    await withExpenses(async ({ app, db, basile, anna }) => {
      const res = await send(app, "/items", {
        method: "POST",
        cookie: anna.cookie,
        body: expenseBody(basile.userId),
      });
      expect(res.status).toBe(201);
      const { expense } = v.parse(ExpenseBody, await json(res));

      const month = await json(await send(app, "/months/2026-11", { cookie: basile.cookie }));
      expect(month).toMatchObject({ expenses: [{ id: expense.id }], currency: "CHF" });

      const overview = await json(await send(app, "/overview", { cookie: basile.cookie }));
      expect(overview).toMatchObject({
        ledger: { balance: { kind: "owes", from: anna.userId, to: basile.userId, amount: 60000 } },
      });
      expect(auditActions(db)).toEqual(["expenses.create_expense"]);
    });
  });

  test("validation failures are 400 and never reach the service", async () => {
    await withExpenses(async ({ app, basile }) => {
      for (const body of [
        { ...expenseBody(basile.userId), amount: 0 },
        { ...expenseBody(basile.userId), amount: 1.5 },
        { ...expenseBody(basile.userId), date: "2026-02-30" },
        { ...expenseBody(basile.userId), description: " " },
        { ...expenseBody(basile.userId), split: "thirds" },
      ]) {
        const res = await send(app, "/items", { method: "POST", cookie: basile.cookie, body });
        expect(res.status).toBe(400);
      }
      const malformed = await send(app, "/items", {
        method: "POST",
        cookie: basile.cookie,
        raw: "{not json",
      });
      expect(malformed.status).toBe(400);
    });
  });

  test("a payer outside the pair is 400", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, "/items", {
        method: "POST",
        cookie: basile.cookie,
        body: expenseBody("u_stranger"),
      });
      expect(res.status).toBe(400);
      expect(await json(res)).toEqual({ kind: "partner_not_found", id: "u_stranger" });
    });
  });

  test("patch and delete; unknown ids are 404", async () => {
    await withExpenses(async ({ app, basile }) => {
      const created = v.parse(
        ExpenseBody,
        await json(
          await send(app, "/items", {
            method: "POST",
            cookie: basile.cookie,
            body: expenseBody(basile.userId),
          }),
        ),
      );
      const patched = await send(app, `/items/${created.expense.id}`, {
        method: "PATCH",
        cookie: basile.cookie,
        body: { split: "income" },
      });
      expect(patched.status).toBe(200);
      expect(await json(patched)).toMatchObject({ expense: { split: "income" } });

      expect(
        (
          await send(app, `/items/${created.expense.id}`, {
            method: "PATCH",
            cookie: basile.cookie,
            body: {},
          })
        ).status,
      ).toBe(400);

      const removed = await send(app, `/items/${created.expense.id}`, {
        method: "DELETE",
        cookie: basile.cookie,
      });
      expect(v.parse(IdBody, await json(removed)).id).toBe(created.expense.id);
      expect(
        (await send(app, "/items/missing", { method: "DELETE", cookie: basile.cookie })).status,
      ).toBe(404);
    });
  });

  test("an id longer than allowed is a 400", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, `/items/${"x".repeat(65)}`, {
        method: "DELETE",
        cookie: basile.cookie,
      });
      expect(res.status).toBe(400);
    });
  });
});

describe("months", () => {
  test("a malformed month is a 400", async () => {
    await withExpenses(async ({ app, basile }) => {
      expect((await send(app, "/months/2026-13", { cookie: basile.cookie })).status).toBe(400);
      expect((await send(app, "/months/november", { cookie: basile.cookie })).status).toBe(400);
    });
  });
});

describe("imports", () => {
  const importBody = (
    paidBy: string,
    rows = [
      { date: "2026-11-05", description: "Coop", amount: 5000, split: "income", fingerprint: FP },
    ],
  ) => ({
    paidBy,
    rows,
  });

  test("imports selected rows, skips repeats, and lists what is already imported", async () => {
    await withExpenses(async ({ app, db, basile }) => {
      const first = await send(app, "/imports", {
        method: "POST",
        cookie: basile.cookie,
        body: importBody(basile.userId),
      });
      expect(first.status).toBe(201);
      expect(await json(first)).toEqual({ created: 1, skipped: 0 });

      const again = await send(app, "/imports", {
        method: "POST",
        cookie: basile.cookie,
        body: importBody(basile.userId),
      });
      expect(await json(again)).toEqual({ created: 0, skipped: 1 });

      const known = await send(app, `/imports/fingerprints?paidBy=${basile.userId}`, {
        cookie: basile.cookie,
      });
      expect(await json(known)).toEqual({ fingerprints: [FP] });
      const missing = await send(app, "/imports/fingerprints", { cookie: basile.cookie });
      expect(missing.status).toBe(400);
      expect(auditActions(db)).toEqual(["expenses.import", "expenses.import"]);
    });
  });

  test("an oversized body is refused before it is parsed", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, "/imports", {
        method: "POST",
        cookie: basile.cookie,
        raw: JSON.stringify({ paidBy: basile.userId, pad: "x".repeat(1024 * 1024 + 1) }),
      });
      expect(res.status).toBe(413);
    });
  });

  test("a small endpoint refuses a large body too", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, "/items", {
        method: "POST",
        cookie: basile.cookie,
        raw: JSON.stringify({ ...expenseBody(basile.userId), pad: "x".repeat(20 * 1024) }),
      });
      expect(res.status).toBe(413);
    });
  });

  test("malformed rows are a 400", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, "/imports", {
        method: "POST",
        cookie: basile.cookie,
        body: importBody(basile.userId, [
          {
            date: "2026-11-05",
            description: "Coop",
            amount: 5000,
            split: "income",
            fingerprint: "nope",
          },
        ]),
      });
      expect(res.status).toBe(400);
    });
  });
});

describe("salaries", () => {
  test("a month outside 2000–2099 is refused", async () => {
    await withExpenses(async ({ app, basile }) => {
      for (const path of ["/salaries/0050-03", "/months/0050-03"]) {
        const res = await send(app, path, {
          method: path.startsWith("/salaries") ? "PUT" : "GET",
          cookie: basile.cookie,
          ...(path.startsWith("/salaries") ? { body: { amount: 1 } } : {}),
        });
        expect(res.status).toBe(400);
      }
    });
  });

  test("sets the caller's own salary; the body cannot name anyone else", async () => {
    await withExpenses(async ({ app, basile, anna }) => {
      const res = await send(app, "/salaries/2026-11", {
        method: "PUT",
        cookie: basile.cookie,
        body: { amount: 600000, userId: anna.userId },
      });
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({
        salary: { userId: basile.userId, month: "2026-11", amount: 600000 },
      });
      const month = await json(await send(app, "/months/2026-11", { cookie: anna.cookie }));
      expect(month).toMatchObject({
        salaries: [{ userId: basile.userId, month: "2026-11", amount: 600000 }],
      });
    });
  });

  test("a negative salary is a 400", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, "/salaries/2026-11", {
        method: "PUT",
        cookie: basile.cookie,
        body: { amount: -1 },
      });
      expect(res.status).toBe(400);
    });
  });
});

describe("settlements", () => {
  const owes = (from: string, to: string, amount: number) => ({
    expected: { kind: "owes", from, to, amount },
  });
  const all = (from: string, to: string, amount: number, months: string[]) => ({
    ...owes(from, to, amount),
    months,
  });

  test("settle a month, reopen it, then settle everything; each step is audited", async () => {
    await withExpenses(async ({ app, db, basile, anna }) => {
      await send(app, "/items", {
        method: "POST",
        cookie: anna.cookie,
        body: expenseBody(basile.userId),
      });
      const settled = await send(app, "/months/2026-11/settlement", {
        method: "POST",
        cookie: anna.cookie,
        body: owes(anna.userId, basile.userId, 60000),
      });
      expect(settled.status).toBe(201);
      expect(await json(settled)).toMatchObject({
        summary: { month: "2026-11", status: { kind: "settled", settledAt: NOW.getTime() } },
      });

      const reopened = await send(app, "/months/2026-11/settlement", {
        method: "DELETE",
        cookie: basile.cookie,
      });
      expect(reopened.status).toBe(200);
      expect(await json(reopened)).toMatchObject({
        summary: { month: "2026-11", status: { kind: "open" } },
      });

      const everything = await send(app, "/settlements", {
        method: "POST",
        cookie: basile.cookie,
        body: all(anna.userId, basile.userId, 60000, ["2026-11"]),
      });
      expect(everything.status).toBe(201);
      expect(await json(everything)).toMatchObject({ months: [{ month: "2026-11" }] });

      expect(auditActions(db)).toEqual([
        "expenses.create_expense",
        "expenses.settle_month",
        "expenses.unsettle_month",
        "expenses.settle_all",
      ]);
      expect(
        db.$client
          .query<{ metadata: string }, []>(
            "SELECT metadata_json AS metadata FROM audit_log WHERE action LIKE 'expenses.%settle%' ORDER BY created_at, rowid",
          )
          .all()
          .map((r): unknown => JSON.parse(r.metadata)),
      ).toEqual([{ month: "2026-11" }, { month: "2026-11" }, { months: ["2026-11"] }]);
    });
  });

  test("a stale balance or an unsettleable month is a 409 that says why", async () => {
    await withExpenses(async ({ app, basile, anna }) => {
      await send(app, "/items", {
        method: "POST",
        cookie: anna.cookie,
        body: expenseBody(basile.userId),
      });
      const stale = await send(app, "/months/2026-11/settlement", {
        method: "POST",
        cookie: anna.cookie,
        body: { expected: { kind: "even" } },
      });
      expect(stale.status).toBe(409);
      expect(await json(stale)).toMatchObject({ kind: "settlement_stale" });

      const current = await send(app, "/months/2026-12/settlement", {
        method: "POST",
        cookie: anna.cookie,
        body: { expected: { kind: "even" } },
      });
      expect(current.status).toBe(409);
      expect(await json(current)).toEqual({
        kind: "month_not_settleable",
        month: "2026-12",
        reason: "not_ended",
      });

      const notSettled = await send(app, "/months/2026-11/settlement", {
        method: "DELETE",
        cookie: anna.cookie,
      });
      expect(notSettled.status).toBe(409);
      expect(await json(notSettled)).toEqual({ kind: "month_not_settled", month: "2026-11" });
    });
  });

  test("settling everything is refused unless the months are the ones the person saw", async () => {
    await withExpenses(async ({ app, db, basile, anna }) => {
      await send(app, "/items", {
        method: "POST",
        cookie: anna.cookie,
        body: expenseBody(basile.userId),
      });
      for (const months of [["2026-10"], ["2026-11", "2026-10"]]) {
        const res = await send(app, "/settlements", {
          method: "POST",
          cookie: anna.cookie,
          body: all(anna.userId, basile.userId, 60000, months),
        });
        expect(res.status).toBe(409);
        expect(await json(res)).toMatchObject({ kind: "settlement_stale" });
      }
      expect(db.$client.query("SELECT COUNT(*) AS n FROM expenses_settlements").get()).toEqual({
        n: 0,
      });
    });
  });

  test("validation failures are 400, an oversized body is 413", async () => {
    await withExpenses(async ({ app, basile }) => {
      for (const [path, body] of [
        ["/months/2026-11/settlement", {}],
        ["/months/2026-11/settlement", { expected: { kind: "owes", amount: 5 } }],
        ["/months/2026-13/settlement", { expected: { kind: "even" } }],
        ["/months/0050-03/settlement", { expected: { kind: "even" } }],
        ["/settlements", { expected: null, months: ["2026-11"] }],
        [
          "/settlements",
          {
            expected: { kind: "owes", from: "u_a", to: "u_a", amount: 1 },
            months: ["2026-11"],
          },
        ],
        ["/settlements", { expected: { kind: "even" } }],
        ["/settlements", { expected: { kind: "even" }, months: [] }],
        ["/settlements", { expected: { kind: "even" }, months: ["2026-13"] }],
      ] as const) {
        const res = await send(app, path, { method: "POST", cookie: basile.cookie, body });
        expect({ path, body, status: res.status }).toEqual({ path, body, status: 400 });
      }
      const badMonth = await send(app, "/months/november/settlement", {
        method: "DELETE",
        cookie: basile.cookie,
      });
      expect(badMonth.status).toBe(400);
      const tooLarge = await send(app, "/settlements", {
        method: "POST",
        cookie: basile.cookie,
        raw: JSON.stringify({ expected: { kind: "even" }, pad: "x".repeat(20 * 1024) }),
      });
      expect(tooLarge.status).toBe(413);
    });
  });

  test("every write into a settled month is a 409 month_locked", async () => {
    await withExpenses(async ({ app, basile, anna }) => {
      const created = v.parse(
        ExpenseBody,
        await json(
          await send(app, "/items", {
            method: "POST",
            cookie: anna.cookie,
            body: expenseBody(basile.userId),
          }),
        ),
      );
      await send(app, "/months/2026-11/settlement", {
        method: "POST",
        cookie: anna.cookie,
        body: owes(anna.userId, basile.userId, 60000),
      });
      const locked = { kind: "month_locked", months: [{ month: "2026-11", status: "settled" }] };
      for (const [method, path, body] of [
        ["POST", "/items", expenseBody(basile.userId)],
        ["PATCH", `/items/${created.expense.id}`, { amount: 1 }],
        ["DELETE", `/items/${created.expense.id}`, undefined],
        ["PUT", "/salaries/2026-11", { amount: 1 }],
        [
          "POST",
          "/imports",
          {
            paidBy: basile.userId,
            rows: [
              {
                date: "2026-11-05",
                description: "Coop",
                amount: 5,
                split: "equal",
                fingerprint: FP,
              },
            ],
          },
        ],
      ] as const) {
        const res = await send(app, path, { method, cookie: basile.cookie, body });
        expect({ method, path, status: res.status }).toEqual({ method, path, status: 409 });
        expect(await json(res)).toEqual(locked);
      }
    });
  });
});

describe("notifications", () => {
  test("a new expense is announced with its creation time; a refused one is not", async () => {
    await withExpenses(async ({ app, basile, anna, announced }) => {
      const created = await send(app, "/items", {
        method: "POST",
        cookie: basile.cookie,
        body: expenseBody(anna.userId),
      });
      expect(created.status).toBe(201);
      const invalid = await send(app, "/items", {
        method: "POST",
        cookie: basile.cookie,
        body: { ...expenseBody(anna.userId), amount: -1 },
      });
      expect(invalid.status).toBe(400);
      expect(announced).toEqual([{ kind: "added", by: basile.userId, at: NOW.getTime() }]);
    });
  });

  test("an import is announced once when it created rows, never when all were repeats", async () => {
    await withExpenses(async ({ app, basile, announced }) => {
      const body = {
        paidBy: basile.userId,
        rows: [
          {
            date: "2026-11-05",
            description: "Coop",
            amount: 5000,
            split: "income",
            fingerprint: FP,
          },
          {
            date: "2026-10-05",
            description: "Migros",
            amount: 700,
            split: "equal",
            fingerprint: "b".repeat(64),
          },
        ],
      };
      const first = await send(app, "/imports", { method: "POST", cookie: basile.cookie, body });
      expect(await json(first)).toEqual({ created: 2, skipped: 0 });
      const again = await send(app, "/imports", { method: "POST", cookie: basile.cookie, body });
      expect(await json(again)).toEqual({ created: 0, skipped: 2 });
      expect(announced).toEqual([{ kind: "added", by: basile.userId, at: NOW.getTime() }]);
    });
  });

  test("settling a month, reopening it and settling everything are each announced", async () => {
    await withExpenses(async ({ app, basile, anna, announced }) => {
      await send(app, "/items", {
        method: "POST",
        cookie: anna.cookie,
        body: expenseBody(basile.userId),
      });
      const expected = {
        expected: { kind: "owes", from: anna.userId, to: basile.userId, amount: 60000 },
      };
      const stale = await send(app, "/months/2026-11/settlement", {
        method: "POST",
        cookie: anna.cookie,
        body: { expected: { kind: "even" } },
      });
      expect(stale.status).toBe(409);
      await send(app, "/months/2026-11/settlement", {
        method: "POST",
        cookie: anna.cookie,
        body: expected,
      });
      await send(app, "/months/2026-11/settlement", { method: "DELETE", cookie: basile.cookie });
      await send(app, "/settlements", {
        method: "POST",
        cookie: basile.cookie,
        body: { ...expected, months: ["2026-11"] },
      });
      expect(announced.filter((a) => a.kind !== "added")).toEqual([
        { kind: "settled", by: anna.userId, months: ["2026-11"] },
        { kind: "reopened", by: basile.userId, month: "2026-11" },
        { kind: "settled", by: basile.userId, months: ["2026-11"] },
      ]);
    });
  });

  test("a failing announcement never fails the write", async () => {
    await withExpenses(
      async ({ app, db, basile, anna }) => {
        const created = await send(app, "/items", {
          method: "POST",
          cookie: anna.cookie,
          body: expenseBody(basile.userId),
        });
        expect(created.status).toBe(201);
        const imported = await send(app, "/imports", {
          method: "POST",
          cookie: basile.cookie,
          body: {
            paidBy: basile.userId,
            rows: [
              {
                date: "2026-11-05",
                description: "Coop",
                amount: 5000,
                split: "equal",
                fingerprint: FP,
              },
            ],
          },
        });
        expect(imported.status).toBe(201);
        const expected = {
          expected: { kind: "owes", from: anna.userId, to: basile.userId, amount: 62500 },
        };
        const settled = await send(app, "/months/2026-11/settlement", {
          method: "POST",
          cookie: anna.cookie,
          body: expected,
        });
        expect(settled.status).toBe(201);
        const reopened = await send(app, "/months/2026-11/settlement", {
          method: "DELETE",
          cookie: anna.cookie,
        });
        expect(reopened.status).toBe(200);
        const everything = await send(app, "/settlements", {
          method: "POST",
          cookie: anna.cookie,
          body: { ...expected, months: ["2026-11"] },
        });
        expect(everything.status).toBe(201);
        expect(auditActions(db)).toEqual([
          "expenses.create_expense",
          "expenses.import",
          "expenses.settle_month",
          "expenses.unsettle_month",
          "expenses.settle_all",
        ]);
      },
      { announcer: "fails" },
    );
  });

  test("a slow announcement never holds up the settle response", async () => {
    await withExpenses(
      async ({ app, basile, anna, announced }) => {
        await send(app, "/items", {
          method: "POST",
          cookie: anna.cookie,
          body: expenseBody(basile.userId),
        });
        const expected = {
          expected: { kind: "owes", from: anna.userId, to: basile.userId, amount: 60000 },
        };
        const settled = await send(app, "/months/2026-11/settlement", {
          method: "POST",
          cookie: anna.cookie,
          body: expected,
        });
        expect(settled.status).toBe(201);
        const reopened = await send(app, "/months/2026-11/settlement", {
          method: "DELETE",
          cookie: anna.cookie,
        });
        expect(reopened.status).toBe(200);
        const everything = await send(app, "/settlements", {
          method: "POST",
          cookie: anna.cookie,
          body: { ...expected, months: ["2026-11"] },
        });
        expect(everything.status).toBe(201);
        expect(announced.map((a) => a.kind)).toEqual(["added", "settled", "reopened", "settled"]);
      },
      { announcer: "hangs" },
    );
  });
});
