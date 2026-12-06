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
  TransferEnvelopeSchema,
} from "../shared/index.ts";
import { createExpensesRoutes } from "./routes.ts";
import { createExpensesService } from "./service.ts";

const BASILE_EMAIL = "basile@example.com";
const ANNA_EMAIL = "anna@example.com";
const FP = "a".repeat(64);

type Person = { userId: string; cookie: string };

type Ctx = {
  app: Hono<{ Variables: SessionVariables }>;
  db: Db;
  basile: Person;
  anna: Person;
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

const withExpenses = async (fn: (ctx: Ctx) => Promise<void>): Promise<void> => {
  await withTestAuth(
    { allowedEmails: `${BASILE_EMAIL},${ANNA_EMAIL}` },
    async ({ auth, membership, db, signSessionCookie }) => {
      const basile = await signIn(auth, signSessionCookie, { name: "Basile", email: BASILE_EMAIL });
      const anna = await signIn(auth, signSessionCookie, { name: "Anna", email: ANNA_EMAIL });
      const service = createExpensesService(db, {
        isMember: membership.allowsEmail,
        currency: "CHF",
      });
      const app = new Hono<{ Variables: SessionVariables }>()
        .use("/api/*", createRequireSession(auth, membership))
        .route("/api/expenses", createExpensesRoutes({ service, audit: createAuditRecorder(db) }));
      await fn({ app, db, basile, anna });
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
        send(app, "/transfers", {
          method: "POST",
          cookie: basile.cookie,
          body: { date: "2026-11-30", from: basile.userId, to: anna.userId, amount: 1 },
        }),
        TransferEnvelopeSchema,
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
        ["POST", "/transfers"],
        ["DELETE", "/transfers/x"],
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

describe("transfers", () => {
  test("record and remove a settle-up", async () => {
    await withExpenses(async ({ app, db, basile, anna }) => {
      const res = await send(app, "/transfers", {
        method: "POST",
        cookie: anna.cookie,
        body: { date: "2026-11-30", from: anna.userId, to: basile.userId, amount: 100 },
      });
      expect(res.status).toBe(201);
      const created = v.parse(v.object({ transfer: IdBody }), await json(res));
      const removed = await send(app, `/transfers/${created.transfer.id}`, {
        method: "DELETE",
        cookie: basile.cookie,
      });
      expect(removed.status).toBe(200);
      expect(auditActions(db)).toEqual(["expenses.create_transfer", "expenses.remove_transfer"]);
    });
  });

  test("from and to must differ", async () => {
    await withExpenses(async ({ app, basile }) => {
      const res = await send(app, "/transfers", {
        method: "POST",
        cookie: basile.cookie,
        body: { date: "2026-11-30", from: basile.userId, to: basile.userId, amount: 100 },
      });
      expect(res.status).toBe(400);
    });
  });
});
