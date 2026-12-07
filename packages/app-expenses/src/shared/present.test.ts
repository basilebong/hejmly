import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import { parseDay, parseMonth } from "./calendar.ts";
import type { ExpensesError } from "./errors.ts";
import {
  type Balance,
  computeLedger,
  type LedgerExpense,
  SETTLEMENT_RETENTION_MS,
} from "./ledger.ts";
import {
  balanceHeadline,
  balanceSubline,
  defaultExpenseDay,
  diffExpense,
  expensesErrorMessage,
  importRefusedMessage,
  loadProblem,
  lockedDateMessage,
  monthEntries,
  monthNamer,
  monthOutcomeText,
  monthRowOutcome,
  monthShareText,
  monthStatusLabel,
  monthsList,
  monthsSentence,
  notSettleableMessage,
  ratioPercent,
  restText,
  salaryNudge,
  settleLockText,
  settleUpNotes,
  settleUpState,
  shareLine,
  splitHelp,
  waitingLabel,
} from "./present.ts";
import type { Household } from "./types.ts";

const A = parseUserId("u_a");
const B = parseUserId("u_b");
const OCT = parseMonth("2026-10");
const NOV = parseMonth("2026-11");
const DEC = parseMonth("2026-12");

const household = (me = A): Household => ({
  currency: "CHF",
  me,
  partners: [
    { id: A, name: "Basile", initial: "B" },
    { id: B, name: "Anna", initial: "A" },
  ],
});

describe("monthShareText", () => {
  const fmt = (n: number): string => `CHF ${(n / 100).toFixed(2)}`;
  test("says who covered whose share, never that anyone still owes", () => {
    expect(monthShareText({ kind: "owes", from: A, to: B, amount: 88577 }, household(), fmt)).toBe(
      "Anna covered CHF 885.77 of your share",
    );
    expect(monthShareText({ kind: "owes", from: B, to: A, amount: 500 }, household(), fmt)).toBe(
      "You covered CHF 5.00 of Anna's share",
    );
    expect(monthShareText({ kind: "even" }, household(), fmt)).toBe("Each paid their share");
    for (const text of [
      monthShareText({ kind: "owes", from: A, to: B, amount: 1 }, household(), fmt),
      monthShareText({ kind: "owes", from: B, to: A, amount: 1 }, household(), fmt),
    ]) {
      expect(text).not.toMatch(/owe/i);
    }
  });
});

describe("balanceHeadline", () => {
  test("says who owes whom in words, from the viewer's side", () => {
    expect(balanceHeadline({ kind: "owes", from: B, to: A, amount: 500 }, household())).toEqual({
      kind: "owes",
      text: "Anna owes you",
      debtor: B,
      amount: 500,
    });
    expect(balanceHeadline({ kind: "owes", from: A, to: B, amount: 500 }, household())).toEqual({
      kind: "owes",
      text: "You owe Anna",
      debtor: A,
      amount: 500,
    });
    expect(balanceHeadline({ kind: "owes", from: A, to: B, amount: 500 }, household(B)).text).toBe(
      "Basile owes you",
    );
    expect(balanceHeadline({ kind: "even" }, household())).toEqual({
      kind: "even",
      text: "You're even",
    });
  });
});

describe("waitingLabel", () => {
  test("names whose salary is missing", () => {
    expect(waitingLabel({ kind: "missing", missing: [A] }, household())).toBe(
      "Waiting for your salary",
    );
    expect(waitingLabel({ kind: "missing", missing: [B] }, household())).toBe(
      "Waiting for Anna's salary",
    );
    expect(waitingLabel({ kind: "missing", missing: [A, B] }, household())).toBe(
      "Waiting for both salaries",
    );
    expect(waitingLabel({ kind: "no_income" }, household())).toBe("Both salaries are zero");
    expect(waitingLabel({ kind: "ready", salaries: [1, 1] }, household())).toBeNull();
  });
});

describe("shareLine", () => {
  const fmt = (n: number) => `#${n}`;
  const pairWeights = { kind: "ready", salaries: [6000, 4000] } as const;

  test("shows the non-payer's share: the money that moves", () => {
    const paidByMe: LedgerExpense = { amount: 1000, paidBy: A, split: "income", month: NOV };
    expect(shareLine(paidByMe, pairWeights, household(), fmt)).toBe("Anna's share #400");
    const paidByAnna: LedgerExpense = { amount: 1000, paidBy: B, split: "equal", month: NOV };
    expect(shareLine(paidByAnna, pairWeights, household(), fmt)).toBe("Your share #500");
  });

  test("pending while the month's salaries can't split it", () => {
    const e: LedgerExpense = { amount: 1000, paidBy: A, split: "income", month: NOV };
    expect(shareLine(e, { kind: "missing", missing: [B] }, household(), fmt)).toBe("Share pending");
    expect(shareLine(e, { kind: "no_income" }, household(), fmt)).toBe("Share pending");
  });

  test("an expense paid by someone outside the pair is not split", () => {
    const e: LedgerExpense = {
      amount: 1000,
      paidBy: parseUserId("u_gone"),
      split: "equal",
      month: NOV,
    };
    expect(shareLine(e, pairWeights, household(), fmt)).toBe("Not split");
  });
});

describe("ratioPercent", () => {
  test("whole percent from the viewer's side, adding up to 100", () => {
    expect(ratioPercent({ kind: "ready", salaries: [6000, 4000] }, household())).toEqual({
      mine: 60,
      theirs: 40,
    });
    expect(ratioPercent({ kind: "ready", salaries: [6000, 4000] }, household(B))).toEqual({
      mine: 40,
      theirs: 60,
    });
    expect(ratioPercent({ kind: "ready", salaries: [2, 1] }, household())).toEqual({
      mine: 67,
      theirs: 33,
    });
    expect(ratioPercent({ kind: "missing", missing: [A] }, household())).toBeNull();
  });
});

const pair = [A, B] as const;

describe("salaryNudge", () => {
  test("asks for my salary first, oldest month first, and lists the others", () => {
    const ledger = computeLedger(
      pair,
      [
        { amount: 100, paidBy: A, split: "income", month: OCT },
        { amount: 100, paidBy: A, split: "income", month: NOV },
      ],
      [{ userId: B, month: OCT, amount: 1 }],
      [],
      DEC,
    );
    expect(salaryNudge(ledger, household())).toEqual({
      kind: "mine",
      month: OCT,
      others: [NOV],
    });
  });

  test("waits on the partner when only their salary is missing", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 100, paidBy: A, split: "income", month: NOV }],
      [{ userId: A, month: NOV, amount: 1 }],
      [],
      DEC,
    );
    expect(salaryNudge(ledger, household())).toEqual({
      kind: "partner",
      month: NOV,
      partner: "Anna",
      others: [],
    });
  });

  test("nothing to nudge when every month is computable", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 100, paidBy: A, split: "equal", month: NOV }],
      [],
      [],
      DEC,
    );
    expect(salaryNudge(ledger, household())).toEqual({ kind: "none" });
  });
});

describe("settleUpState", () => {
  const name = (m: string) => m;

  test("offers the ended, final months and says which open months are left out and why", () => {
    const ledger = computeLedger(
      pair,
      [
        { amount: 1000, paidBy: A, split: "equal", month: OCT },
        { amount: 1000, paidBy: A, split: "income", month: NOV },
        { amount: 4000, paidBy: B, split: "equal", month: DEC },
      ],
      [],
      [],
      DEC,
    );
    expect(settleUpState(ledger, DEC)).toEqual({
      kind: "ready",
      months: [OCT],
      balance: { kind: "owes", from: B, to: A, amount: 500 },
      partial: true,
      notEnded: [DEC],
      waiting: [NOV],
    });
  });

  test("covers the whole headline when every open month can be settled", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 1000, paidBy: A, split: "equal", month: OCT }],
      [],
      [],
      DEC,
    );
    expect(settleUpState(ledger, DEC)).toEqual({
      kind: "ready",
      months: [OCT],
      balance: { kind: "owes", from: B, to: A, amount: 500 },
      partial: false,
      notEnded: [],
      waiting: [],
    });
  });

  test("lists months oldest first", () => {
    const sep = parseMonth("2026-09");
    const ledger = computeLedger(
      pair,
      [
        { amount: 1000, paidBy: A, split: "equal", month: sep },
        { amount: 1000, paidBy: A, split: "equal", month: OCT },
        { amount: 1000, paidBy: A, split: "income", month: parseMonth("2026-08") },
        { amount: 1000, paidBy: A, split: "income", month: NOV },
      ],
      [],
      [],
      DEC,
    );
    expect(settleUpState(ledger, DEC)).toMatchObject({
      months: [sep, OCT],
      waiting: [parseMonth("2026-08"), NOV],
    });
  });

  test("a month that is still running is not ended even while it waits for salaries", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 1000, paidBy: A, split: "income", month: DEC }],
      [],
      [],
      DEC,
    );
    expect(settleUpState(ledger, DEC)).toEqual({ kind: "nothing", notEnded: [DEC], waiting: [] });
    expect(settleUpState(computeLedger(pair, [], [], [], DEC), DEC)).toEqual({
      kind: "nothing",
      notEnded: [],
      waiting: [],
    });
  });

  test("notes say when each left-out month can be settled", () => {
    expect(settleUpNotes({ notEnded: [DEC], waiting: [NOV, OCT] }, name)).toEqual([
      "2026-12 can be settled once it's over.",
      "2026-10 and 2026-11 can be settled once both salaries are in.",
    ]);
    expect(settleUpNotes({ notEnded: [], waiting: [] }, name)).toEqual([]);
  });
});

describe("settleLockText", () => {
  const name = (m: string) => m;
  const date = (at: number) => `day ${at}`;

  test("says what settling locks, when the app deletes the details and how long backups keep them", () => {
    expect(settleLockText([OCT], 7, name, date)).toBe(
      "Settling locks 2026-10 and deletes its expenses and salaries on day 7; backups keep them up to 30 more days. You can undo it until then.",
    );
    expect(settleLockText([NOV, OCT], 7, name, date)).toBe(
      "Settling locks 2026-10 and 2026-11, and deletes their expenses and salaries on day 7; backups keep them up to 30 more days. You can undo it until then.",
    );
    expect(settleLockText([parseMonth("2026-09"), OCT, NOV], 7, name, date)).toBe(
      "Settling locks 3 months and deletes their expenses and salaries on day 7; backups keep them up to 30 more days. You can undo it until then.",
    );
  });
});

describe("monthOutcomeText", () => {
  const fmt = (n: number) => `CHF ${n}`;

  test("describes what the month itself came to, from the viewer's side, not a payment", () => {
    expect(monthOutcomeText({ kind: "owes", from: B, to: A, amount: 5 }, household(), fmt)).toBe(
      "Anna owed you CHF 5 for this month",
    );
    expect(monthOutcomeText({ kind: "owes", from: A, to: B, amount: 5 }, household(), fmt)).toBe(
      "You owed Anna CHF 5 for this month",
    );
    expect(monthOutcomeText({ kind: "even" }, household(), fmt)).toBe("Even");
  });
});

describe("restText", () => {
  const fmt = (n: number) => `CHF ${n}`;

  test("says what the headline holds beyond what can be settled now", () => {
    const owes = (from: typeof A, to: typeof A): Balance => ({ kind: "owes", from, to, amount: 7 });
    expect(restText(owes(A, B), household(), fmt)).toBe(
      "In months you can't settle yet, you owe Anna CHF 7.",
    );
    expect(restText(owes(B, A), household(), fmt)).toBe(
      "In months you can't settle yet, Anna owes you CHF 7.",
    );
    expect(restText({ kind: "even" }, household(), fmt)).toBeNull();
  });
});

describe("balanceSubline", () => {
  const fmt = (n: number) => `CHF ${n}`;
  const subline = (expenses: LedgerExpense[]) => {
    const ledger = computeLedger(pair, expenses, [], [], DEC);
    return balanceSubline(ledger, settleUpState(ledger, DEC), household(), fmt);
  };

  test("nothing open to settle only when nothing is settleable and nothing is owed", () => {
    expect(subline([])).toEqual({ main: "Nothing open to settle", rest: null });
    expect(subline([{ amount: 100, paidBy: A, split: "equal", month: DEC }])).toEqual({
      main: "In months you can't settle yet",
      rest: null,
    });
  });

  test("open months that net to zero still show what settling now would move", () => {
    expect(
      subline([
        { amount: 100, paidBy: A, split: "equal", month: OCT },
        { amount: 100, paidBy: B, split: "equal", month: DEC },
      ]),
    ).toEqual({
      main: "Even across months not settled yet",
      rest: "In months you can't settle yet, you owe Anna CHF 50.",
    });
  });

  test("a balance with settleable months says what is left over", () => {
    expect(
      subline([
        { amount: 300, paidBy: A, split: "equal", month: OCT },
        { amount: 100, paidBy: B, split: "equal", month: DEC },
      ]),
    ).toEqual({
      main: "Across months not settled yet",
      rest: "In months you can't settle yet, you owe Anna CHF 50.",
    });
    expect(subline([{ amount: 300, paidBy: A, split: "equal", month: OCT }])).toEqual({
      main: "Across months not settled yet",
      rest: null,
    });
  });
});

describe("monthRowOutcome", () => {
  const fmt = (n: number) => `CHF ${n}`;
  const summaryOf = (month: typeof NOV, ledger: ReturnType<typeof computeLedger>) => {
    const found = ledger.months.find((m) => m.month === month);
    if (found === undefined) throw new Error(`no summary for ${month}`);
    return found;
  };

  test("a waiting month names both its net and what it waits for", () => {
    const ledger = computeLedger(
      pair,
      [
        { amount: 300, paidBy: A, split: "equal", month: NOV },
        { amount: 100, paidBy: A, split: "income", month: NOV },
      ],
      [{ userId: A, month: NOV, amount: 1 }],
      [],
      DEC,
    );
    expect(monthRowOutcome(summaryOf(NOV, ledger), household(), fmt)).toBe(
      "You covered CHF 150 of Anna's share, Waiting for Anna's salary",
    );
  });

  test("an open month names its net, a settled one its outcome", () => {
    const ledger = computeLedger(
      pair,
      [{ amount: 300, paidBy: A, split: "equal", month: NOV }],
      [],
      [],
      DEC,
    );
    const open = summaryOf(NOV, ledger);
    expect(monthRowOutcome(open, household(), fmt)).toBe("You covered CHF 150 of Anna's share");
    const settlement: Balance = { kind: "owes", from: B, to: A, amount: 150 };
    expect(
      monthRowOutcome(
        {
          ...open,
          status: {
            kind: "settled",
            settledAt: 1,
            purgeAt: 1 + SETTLEMENT_RETENTION_MS,
            settlement,
          },
        },
        household(),
        fmt,
      ),
    ).toBe(monthOutcomeText(settlement, household(), fmt));
  });
});

describe("monthNamer", () => {
  const format = (m: string, withYear: boolean) => (withYear ? `${m} with year` : m);

  test("adds the year only to months outside the current year", () => {
    const name = monthNamer(DEC, format);
    expect(name(NOV)).toBe("2026-11");
    expect(name(parseMonth("2025-12"))).toBe("2025-12 with year");
    expect(name(parseMonth("2027-01"))).toBe("2027-01 with year");
  });
});

describe("notSettleableMessage", () => {
  test("says why a month can't be settled", () => {
    const name = (m: string) => m;
    expect(notSettleableMessage(NOV, "settled", name)).toBe("2026-11 is already settled.");
    expect(notSettleableMessage(NOV, "waiting", name)).toBe(
      "2026-11 can be settled once both salaries are in.",
    );
  });
});

describe("importRefusedMessage", () => {
  test("says nothing was imported, which months were settled meanwhile, and what changed", () => {
    const name = (m: string) => m;
    expect(importRefusedMessage([{ month: OCT, status: "settled" }], name)).toBe(
      "Nothing was imported: 2026-10 was settled meanwhile. Its rows are now greyed out.",
    );
    expect(
      importRefusedMessage(
        [
          { month: NOV, status: "settled" },
          { month: OCT, status: "archived" },
        ],
        name,
      ),
    ).toBe(
      "Nothing was imported: 2026-10 and 2026-11 were settled meanwhile. Their rows are now greyed out.",
    );
  });
});

describe("monthStatusLabel", () => {
  const date = (at: number) => `day ${at}`;

  test("open months have no label; settled ones say until when their details are kept", () => {
    expect(monthStatusLabel({ kind: "open" }, date)).toBeNull();
    expect(
      monthStatusLabel(
        { kind: "settled", settledAt: 1, purgeAt: 9, settlement: { kind: "even" } },
        date,
      ),
    ).toBe("Settled · details kept until day 9");
    expect(
      monthStatusLabel(
        {
          kind: "archived",
          settledAt: 1,
          purgedAt: 9,
          total: 3,
          settlement: { kind: "even" },
        },
        date,
      ),
    ).toBe("Settled · details deleted");
  });
});

describe("monthEntries", () => {
  test("merges months and archived tombstones, newest first", () => {
    const ledger = computeLedger(
      pair,
      [
        { amount: 1000, paidBy: A, split: "equal", month: DEC },
        { amount: 1000, paidBy: A, split: "equal", month: OCT },
      ],
      [],
      [
        {
          month: NOV,
          status: {
            kind: "archived",
            settledAt: 1,
            purgedAt: 1 + SETTLEMENT_RETENTION_MS,
            total: 300,
            settlement: { kind: "even" },
          },
        },
        {
          month: parseMonth("2026-09"),
          status: {
            kind: "archived",
            settledAt: 1,
            purgedAt: 2,
            total: 300,
            settlement: { kind: "even" },
          },
        },
      ],
      DEC,
    );
    expect(monthEntries(ledger).map((e) => [e.kind, e.month])).toEqual([
      ["month", DEC],
      ["archived", NOV],
      ["month", OCT],
      ["archived", parseMonth("2026-09")],
    ]);
  });
});

describe("lockedDateMessage", () => {
  test("refuses a date in a settled or archived month and says what to do", () => {
    expect(lockedDateMessage("settled", "November")).toBe(
      "November is settled. Pick another date, or undo November's settlement first.",
    );
    expect(lockedDateMessage("archived", "November")).toBe(
      "November is settled and its details are deleted. Pick another date.",
    );
  });
});

describe("expensesErrorMessage", () => {
  const name = (m: string) => m;
  const say = (e: ExpensesError) => expensesErrorMessage(e, name);

  test("a locked month says why and how to change it", () => {
    expect(say({ kind: "month_locked", months: [{ month: NOV, status: "settled" }] })).toBe(
      "2026-11 is settled. Undo the settlement to change it.",
    );
    expect(say({ kind: "month_locked", months: [{ month: NOV, status: "archived" }] })).toBe(
      "2026-11 is settled and its details are deleted. It can't be changed.",
    );
    expect(
      say({
        kind: "month_locked",
        months: [
          { month: OCT, status: "settled" },
          { month: NOV, status: "settled" },
        ],
      }),
    ).toBe("2026-10 and 2026-11 are settled. Undo their settlements to change them.");
    expect(
      say({
        kind: "month_locked",
        months: [
          { month: OCT, status: "archived" },
          { month: NOV, status: "settled" },
        ],
      }),
    ).toBe("2026-10 and 2026-11 are settled, so they can't be changed.");
  });

  test("settling problems say what happened", () => {
    expect(say({ kind: "month_not_settleable", month: NOV, reason: "not_ended" })).toBe(
      "2026-11 isn't over yet, so it can't be settled.",
    );
    expect(say({ kind: "month_not_settleable", month: NOV, reason: "waiting" })).toBe(
      "2026-11 can be settled once both salaries are in.",
    );
    expect(say({ kind: "month_not_settleable", month: NOV, reason: "empty" })).toBe(
      "2026-11 has no expenses to settle.",
    );
    expect(say({ kind: "month_not_settleable", month: NOV, reason: "settled" })).toBe(
      "2026-11 is already settled.",
    );
    expect(say({ kind: "month_not_settleable", month: NOV, reason: "archived" })).toBe(
      "2026-11 is already settled.",
    );
    expect(say({ kind: "nothing_to_settle" })).toBe("There's nothing to settle right now.");
    expect(
      say({ kind: "settlement_stale", expected: { kind: "even" }, actual: { kind: "even" } }),
    ).toBe("The months ready to settle changed. Check them and try again.");
    expect(
      say({
        kind: "settlement_stale",
        expected: { kind: "owes", from: A, to: B, amount: 500 },
        actual: { kind: "owes", from: A, to: B, amount: 500 },
      }),
    ).toBe("The months ready to settle changed. Check them and try again.");
    expect(
      say({
        kind: "settlement_stale",
        expected: { kind: "even" },
        actual: { kind: "owes", from: A, to: B, amount: 500 },
      }),
    ).toBe("The balance changed. Check the new amount and try again.");
    expect(say({ kind: "month_not_settled", month: NOV })).toBe(
      "2026-11 isn't settled, so there's nothing to undo.",
    );
    expect(say({ kind: "month_archived", month: NOV })).toBe(
      "2026-11's details are already deleted, so the settlement can't be undone.",
    );
  });

  test("other errors fall back to the action's own message", () => {
    expect(say({ kind: "invalid_input", message: "x" })).toBeNull();
    expect(say({ kind: "not_a_partner" })).toBeNull();
  });
});

describe("defaultExpenseDay", () => {
  test("today in the current month, else the month's last day", () => {
    const today = parseDay("2026-11-14");
    expect(defaultExpenseDay(NOV, today)).toBe(today);
    expect(defaultExpenseDay(OCT, today)).toBe(parseDay("2026-10-31"));
    expect(defaultExpenseDay(parseMonth("2024-02"), today)).toBe(parseDay("2024-02-29"));
    expect(defaultExpenseDay(parseMonth("2027-01"), today)).toBe(parseDay("2027-01-01"));
  });
});

describe("monthsSentence", () => {
  test("names up to two months, oldest first, then counts", () => {
    const name = (m: string) => m;
    expect(monthsSentence([NOV], name)).toBe("2026-11");
    expect(monthsSentence([OCT, NOV], name)).toBe("2026-10 and 2026-11");
    expect(monthsSentence([NOV, OCT], name)).toBe("2026-10 and 2026-11");
    expect(monthsSentence([OCT, NOV, parseMonth("2026-12")], name)).toBe("3 months");
  });
});

describe("monthsList", () => {
  test("names every month, oldest first, joining the last with and", () => {
    const name = (m: string) => m;
    expect(monthsList([NOV], name)).toBe("2026-11");
    expect(monthsList([NOV, OCT], name)).toBe("2026-10 and 2026-11");
    expect(monthsList([DEC, OCT, NOV], name)).toBe("2026-10, 2026-11 and 2026-12");
  });
});

describe("diffExpense", () => {
  const before = {
    date: parseDay("2026-11-03"),
    description: "Sofa",
    amount: 10000,
    paidBy: A,
    split: "equal",
  } as const;

  test("only the fields that changed; null when nothing did", () => {
    expect(diffExpense(before, { ...before })).toBeNull();
    expect(diffExpense(before, { ...before, amount: 9000, split: "income" })).toEqual({
      amount: 9000,
      split: "income",
    });
    expect(diffExpense(before, { ...before, date: parseDay("2026-10-31"), paidBy: B })).toEqual({
      date: parseDay("2026-10-31"),
      paidBy: B,
    });
  });
});

describe("splitHelp", () => {
  const fmt = (n: number) => `#${n}`;
  const ready = { kind: "ready", salaries: [6000, 4000] } as const;
  const base = { amount: 1000, paidBy: A, month: NOV, weights: ready } as const;

  test("50/50 names the non-payer's half", () => {
    expect(splitHelp({ ...base, split: "equal" }, household(), fmt)).toBe(
      "Each pays half. Anna's share: #500",
    );
    expect(splitHelp({ ...base, split: "equal", paidBy: B }, household(), fmt)).toBe(
      "Each pays half. Your share: #500",
    );
    expect(splitHelp({ ...base, split: "equal", amount: null }, household(), fmt)).toBe(
      "Each pays half.",
    );
  });

  test("by salary shows the month's ratio and the share, or says it's waiting", () => {
    expect(splitHelp({ ...base, split: "income" }, household(), fmt)).toBe(
      "Split by this month's salaries (60 / 40). Anna's share: #400",
    );
    expect(splitHelp({ ...base, split: "income", amount: null }, household(), fmt)).toBe(
      "Split by this month's salaries (60 / 40).",
    );
    expect(
      splitHelp(
        { ...base, split: "income", weights: { kind: "missing", missing: [B] } },
        household(),
        fmt,
      ),
    ).toBe("This month's salaries aren't in yet. The share is worked out once they are.");
    expect(splitHelp({ ...base, split: "income", weights: null }, household(), fmt)).toBe(
      "Split by that month's salaries, once both are in.",
    );
  });
});

describe("loadProblem", () => {
  test("household problems explain themselves and can't be retried away", () => {
    expect(loadProblem("household_changed")).toEqual({
      title: "Expenses are locked to the original pair",
      hint: "The household's members changed since the first expense. The server owner has to sort this out.",
      retry: false,
    });
    expect(loadProblem("currency_changed").retry).toBe(false);
    expect(loadProblem("not_a_pair").retry).toBe(false);
    expect(loadProblem("not_a_partner").retry).toBe(false);
  });

  test("anything else is treated as a connection problem", () => {
    expect(loadProblem("constructor").retry).toBe(true);
    expect(loadProblem(null)).toEqual({
      title: "Couldn't load expenses",
      hint: "Check your connection and try again.",
      retry: true,
    });
  });
});
