import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPushService,
  type Db,
  type PushRequest,
  type PushService,
} from "@hejmly/core/server";
import { sessions, users } from "@hejmly/core/server/schema";
import { createTestDevice, type TestDevice, withTestAuth } from "@hejmly/core/server/test";
import {
  type PushMessage,
  PushMessageSchema,
  parseSessionId,
  parseUserId,
  type UserId,
} from "@hejmly/core/shared";
import { shutdownManager } from "bunqueue/client";
import * as v from "valibot";
import {
  type CreateExpenseInput,
  FingerprintSchema,
  type ImportRow,
  type Month,
  type MonthSummary,
  parseDay,
  parseMonth,
  settledStatus,
  summarizeMonth,
} from "../shared/index.ts";
import { createExpensesAnnouncer, type ExpensesAnnouncer } from "./announcer.ts";
import { createSettlementPurger } from "./purger.ts";
import { createExpensesService, type ExpensesService } from "./service.ts";

const ANNA = parseUserId("u_anna");
const BASILE = parseUserId("u_basile");
const OCT = parseMonth("2026-10");
const NOV = parseMonth("2026-11");
const DEC_2025 = parseMonth("2025-12");
const TODAY = new Date("2026-12-10T12:00:00Z");
const SETTLED_AT = new Date("2026-12-10T09:00:00Z").getTime();
const DELETION = "Details are deleted on 17 Dec unless one of you undoes it.";

const settled = (...months: Month[]): MonthSummary[] =>
  months.map((month) => ({
    ...summarizeMonth(month, [ANNA, BASILE], [], [], { kind: "open" }),
    status: settledStatus({ kind: "even" }, SETTLED_AT),
  }));
const WINDOW_MS = 300;
const GRACE_MS = 50;

type Ctx = {
  db: Db;
  expenses: ExpensesService;
  push: PushService;
  announcer: ExpensesAnnouncer;
  sent: PushRequest[];
  annaPhone: TestDevice;
  basilePhone: TestDevice;
};

const endpointOf = (who: string) => `https://fcm.googleapis.com/fcm/send/${who}`;

const seed = async (db: Db): Promise<void> => {
  const now = new Date();
  await db.insert(users).values([
    { id: ANNA, name: "Anna", email: "anna@example.com", createdAt: now, updatedAt: now },
    { id: BASILE, name: "Basile", email: "basile@example.com", createdAt: now, updatedAt: now },
  ]);
  await db.insert(sessions).values(
    [ANNA, BASILE].map((user) => ({
      id: `s_${user}`,
      token: `token-${user}`,
      userId: user,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      createdAt: now,
      updatedAt: now,
    })),
  );
};

const as = (user: UserId) => ({ userId: user, sessionId: parseSessionId(`s_${user}`) });

const withAnnouncer = async (fn: (ctx: Ctx) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), "hejmly-expenses-announce-"));
  try {
    await withTestAuth({}, async ({ db }) => {
      await seed(db);
      const sent: PushRequest[] = [];
      const push = createPushService(db, {
        isMember: () => true,
        subject: "https://hejmly.example",
        send: async (req) => {
          sent.push(req);
          return { status: 201 };
        },
      });
      const annaPhone = await createTestDevice();
      const basilePhone = await createTestDevice();
      await push.subscribe(as(ANNA), annaPhone.subscription(endpointOf("anna")));
      await push.subscribe(as(BASILE), basilePhone.subscription(endpointOf("basile")));
      const expenses = createExpensesService(db, {
        isMember: () => true,
        currency: "CHF",
        timeZone: "Europe/Zurich",
      });
      const announcer = createExpensesAnnouncer({
        service: expenses,
        push,
        dataPath: join(dir, "announce.db"),
        timeZone: "Europe/Zurich",
        now: () => TODAY,
        windowMs: WINDOW_MS,
        graceMs: GRACE_MS,
      });
      try {
        await fn({ db, expenses, push, announcer, sent, annaPhone, basilePhone });
      } finally {
        await announcer.close();
        shutdownManager();
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const expense = (description: string, paidBy: UserId): CreateExpenseInput => ({
  date: parseDay("2026-11-03"),
  description,
  amount: 4200,
  paidBy,
  split: "equal",
});

const add = async (ctx: Ctx, description: string, by: UserId) => {
  const created = await ctx.expenses.createExpense(by, expense(description, by));
  if (created.kind === "err") throw new Error(`could not add ${description}`);
  await ctx.announcer.expensesAdded(by, created.value.createdAt);
  return created.value;
};

const importRow = (date: string, fingerprint: string): ImportRow => ({
  date: parseDay(date),
  description: "Coop",
  amount: 5000,
  split: "income",
  fingerprint: v.parse(FingerprintSchema, fingerprint.repeat(64)),
});

const waitForSends = async (ctx: Ctx, expected: number): Promise<void> => {
  const deadline = Date.now() + WINDOW_MS * 2 + GRACE_MS + 3000;
  while (ctx.sent.length < expected && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
  }
  await new Promise((r) => setTimeout(r, WINDOW_MS));
};

const messagesFor = async (ctx: Ctx, who: "anna" | "basile"): Promise<PushMessage[]> => {
  const phone = who === "anna" ? ctx.annaPhone : ctx.basilePhone;
  return Promise.all(
    ctx.sent
      .filter((r) => r.endpoint === endpointOf(who))
      .map(async (r) => v.parse(PushMessageSchema, JSON.parse(await phone.decrypt(r.body)))),
  );
};

const atWindowStart = async (): Promise<void> => {
  const into = Date.now() % WINDOW_MS;
  if (into > WINDOW_MS / 3) await new Promise((r) => setTimeout(r, WINDOW_MS - into + 5));
};

const additionTagPattern = expect.stringMatching(/^expenses-[A-Za-z0-9_-]+$/);

describe("expenses announcer: new expenses", () => {
  test("one notification per person and window, to the other partner, counting what they added", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      await add(ctx, "Sofa", ANNA);
      await add(ctx, "Lamp", ANNA);
      await add(ctx, "Rent", BASILE);
      await waitForSends(ctx, 2);

      const toBasile = await messagesFor(ctx, "basile");
      const toAnna = await messagesFor(ctx, "anna");
      expect(toBasile).toEqual([
        {
          title: "Expenses",
          body: "Anna added 2 expenses to November",
          tag: additionTagPattern,
          url: "/expenses/2026-11",
        },
      ]);
      expect(toAnna).toEqual([
        {
          title: "Expenses",
          body: "Basile added an expense to November",
          tag: additionTagPattern,
          url: "/expenses/2026-11",
        },
      ]);
      expect(toBasile[0]?.tag).not.toBe(toAnna[0]?.tag);
    });
  });

  test("never puts a description or an amount in the notification", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      await add(ctx, "Therapy", ANNA);
      await waitForSends(ctx, 1);
      const [message] = await messagesFor(ctx, "basile");
      expect(message).toBeDefined();
      const shown = [message?.title, message?.body, message?.url].join(" ");
      expect(shown).not.toMatch(/Therapy|42/);
    });
  });

  test("an import is one notification counting the rows it created, across its months", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      const imported = await ctx.expenses.importRows(ANNA, {
        paidBy: ANNA,
        rows: [importRow("2026-10-30", "a"), importRow("2026-11-02", "b")],
      });
      if (imported.kind === "err") throw new Error("could not import");
      await ctx.announcer.expensesAdded(ANNA, imported.value.createdAt);
      await waitForSends(ctx, 1);
      expect(await messagesFor(ctx, "basile")).toEqual([
        {
          title: "Expenses",
          body: "Anna added 2 expenses to October and November",
          tag: additionTagPattern,
          url: "/expenses",
        },
      ]);
      expect(await messagesFor(ctx, "anna")).toEqual([]);
    });
  });

  test("expenses removed before the window closes are not announced", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      const sofa = await add(ctx, "Sofa", ANNA);
      await ctx.expenses.removeExpense(ANNA, sofa.id);
      await waitForSends(ctx, 1);
      expect(ctx.sent).toEqual([]);
    });
  });

  test("adds racing each other still produce a single notification", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      const created = await Promise.all(
        ["Sofa", "Lamp", "Rug", "Desk"].map((d) =>
          ctx.expenses.createExpense(ANNA, expense(d, ANNA)),
        ),
      );
      await Promise.all(
        created.map((r) =>
          r.kind === "ok"
            ? ctx.announcer.expensesAdded(ANNA, r.value.createdAt)
            : Promise.resolve(),
        ),
      );
      await waitForSends(ctx, 1);
      expect(await messagesFor(ctx, "basile")).toMatchObject([
        { body: "Anna added 4 expenses to November" },
      ]);
    });
  });

  test("a late report of expenses already announced does not announce the window again", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      await add(ctx, "Sofa", ANNA);
      const lamp = await ctx.expenses.createExpense(ANNA, expense("Lamp", ANNA));
      if (lamp.kind === "err") throw new Error("could not add Lamp");
      await waitForSends(ctx, 1);
      expect(await messagesFor(ctx, "basile")).toMatchObject([
        { body: "Anna added 2 expenses to November" },
      ]);
      await ctx.announcer.expensesAdded(ANNA, lamp.value.createdAt);
      await waitForSends(ctx, 2);
      expect(await messagesFor(ctx, "basile")).toHaveLength(1);
    });
  });

  test("an expense from a window whose job already ran gets its own follow-up", async () => {
    await withAnnouncer(async (ctx) => {
      await atWindowStart();
      const sofa = await add(ctx, "Sofa", ANNA);
      await waitForSends(ctx, 1);
      const sameWindow = createExpensesService(ctx.db, {
        isMember: () => true,
        currency: "CHF",
        timeZone: "Europe/Zurich",
        now: () => new Date(sofa.createdAt),
      });
      const lamp = await sameWindow.createExpense(ANNA, expense("Lamp", ANNA));
      if (lamp.kind === "err") throw new Error("could not add Lamp");
      await ctx.announcer.expensesAdded(ANNA, lamp.value.createdAt);
      await waitForSends(ctx, 2);
      const received = await messagesFor(ctx, "basile");
      expect(received).toMatchObject([
        { body: "Anna added an expense to November" },
        { body: "Anna added an expense to November" },
      ]);
      expect(received[1]?.tag).not.toBe(received[0]?.tag);
    });
  });
});

describe("expenses announcer: settlements", () => {
  test("settling and reopening tell the other partner right away, one tag per month", async () => {
    await withAnnouncer(async (ctx) => {
      await ctx.announcer.monthsSettled(ANNA, settled(NOV));
      expect(await messagesFor(ctx, "basile")).toEqual([
        {
          title: "Expenses",
          body: `Anna settled November. ${DELETION}`,
          tag: "expenses-settle-2026-11",
          url: "/expenses/2026-11",
        },
      ]);
      await ctx.announcer.monthReopened(ANNA, NOV);
      await ctx.announcer.monthsSettled(BASILE, settled(NOV, OCT));
      expect(await messagesFor(ctx, "basile")).toEqual([
        expect.objectContaining({ body: `Anna settled November. ${DELETION}` }),
        {
          title: "Expenses",
          body: "Anna undid the November settlement",
          tag: "expenses-settle-2026-11",
          url: "/expenses/2026-11",
        },
      ]);
      expect(await messagesFor(ctx, "anna")).toEqual([
        {
          title: "Expenses",
          body: `Basile settled October and November. ${DELETION}`,
          tag: "expenses-settle-2026-10-2026-11",
          url: "/expenses",
        },
      ]);
    });
  });

  test("a month from another year is named with its year", async () => {
    await withAnnouncer(async (ctx) => {
      await ctx.announcer.monthsSettled(ANNA, settled(DEC_2025));
      await ctx.announcer.monthReopened(ANNA, DEC_2025);
      expect((await messagesFor(ctx, "basile")).map((m) => m.body)).toEqual([
        `Anna settled December 2025. ${DELETION}`,
        "Anna undid the December 2025 settlement",
      ]);
    });
  });

  test("each kind of notification follows its own switch", async () => {
    await withAnnouncer(async (ctx) => {
      await ctx.push.updatePreferences(BASILE, { expenses_added: false });
      await atWindowStart();
      await add(ctx, "Sofa", ANNA);
      await ctx.announcer.monthsSettled(ANNA, settled(NOV));
      await waitForSends(ctx, 2);
      expect(await messagesFor(ctx, "basile")).toMatchObject([
        { body: `Anna settled November. ${DELETION}` },
      ]);

      await ctx.push.updatePreferences(BASILE, { expenses_added: true, expenses_settled: false });
      await ctx.announcer.monthReopened(ANNA, NOV);
      expect(await messagesFor(ctx, "basile")).toHaveLength(1);
    });
  });

  test("someone outside the pair announces nothing", async () => {
    await withAnnouncer(async (ctx) => {
      const eve = parseUserId("u_eve");
      await ctx.announcer.monthsSettled(eve, settled(NOV));
      await ctx.announcer.monthReopened(eve, NOV);
      expect(ctx.sent).toEqual([]);
    });
  });
});

describe("expenses announcer: job store", () => {
  test("shares the embedded job store with the settlement purger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hejmly-jobs-"));
    try {
      await withTestAuth({}, async ({ db }) => {
        const service = createExpensesService(db, {
          isMember: () => true,
          currency: "CHF",
          timeZone: "Europe/Zurich",
        });
        const dataPath = join(dir, "jobs.db");
        const purger = createSettlementPurger({
          service,
          dataPath,
          pruneExpired: () => {},
          checkpoint: () => ({ kind: "done" }),
        });
        const announcer = createExpensesAnnouncer({
          service,
          push: { notify: async () => ({ kind: "ok", value: { sent: 0, removed: 0, failed: 0 } }) },
          dataPath,
          timeZone: "Europe/Zurich",
        });
        await announcer.close();
        await purger.close();
        shutdownManager();
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
