import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { parseDay, parseMonth } from "./calendar.ts";
import { type Fingerprint, FingerprintSchema } from "./fingerprint.ts";
import type { MonthLock } from "./ledger.ts";
import {
  buildCandidates,
  type Candidate,
  groupByMonth,
  isSelectable,
  pickPrompt,
  selectionTotal,
  toImportRows,
} from "./selection.ts";
import type { DebitRow } from "./statement.ts";

const fp = (c: string): Fingerprint => v.parse(FingerprintSchema, c.repeat(64));

const debit = (line: number, date: string, amount: number, description = "Coop"): DebitRow => ({
  kind: "debit",
  line,
  date: parseDay(date),
  description,
  amount,
});

const CANDIDATES = (): Candidate[] =>
  buildCandidates(
    [
      { row: debit(2, "2026-10-30", 1000), fingerprint: fp("a") },
      { row: debit(3, "2026-11-02", 2000), fingerprint: fp("b") },
      { row: debit(4, "2026-11-05", 3000), fingerprint: fp("c") },
    ],
    new Set([fp("b")]),
    () => null,
  );

const NOV = parseMonth("2026-11");

describe("buildCandidates", () => {
  test("marks rows already imported", () => {
    expect(CANDIDATES().map((c) => [c.fingerprint, c.state])).toEqual([
      [fp("a"), { kind: "new" }],
      [fp("b"), { kind: "duplicate" }],
      [fp("c"), { kind: "new" }],
    ]);
  });

  test("marks rows dated in a settled or archived month, even ones imported before", () => {
    const locks = new Map<string, MonthLock>([[NOV, "archived"]]);
    const built = buildCandidates(
      [
        { row: debit(2, "2026-10-30", 1000), fingerprint: fp("a") },
        { row: debit(3, "2026-11-02", 2000), fingerprint: fp("b") },
        { row: debit(4, "2026-11-05", 3000), fingerprint: fp("c") },
      ],
      new Set([fp("b")]),
      (month) => locks.get(month) ?? null,
    );
    expect(built.map((c) => c.state)).toEqual([
      { kind: "new" },
      { kind: "locked", lock: "archived" },
      { kind: "locked", lock: "archived" },
    ]);
    expect(built.map(isSelectable)).toEqual([true, false, false]);
  });
});

describe("selectionTotal", () => {
  test("counts and sums only selected, non-duplicate rows", () => {
    expect(selectionTotal(CANDIDATES(), new Set([fp("a"), fp("b")]))).toEqual({
      count: 1,
      amount: 1000,
    });
  });
});

describe("groupByMonth", () => {
  test("newest month first, newest row first within a month", () => {
    const groups = groupByMonth(CANDIDATES());
    expect(groups.map((g) => g.month)).toEqual([parseMonth("2026-11"), parseMonth("2026-10")]);
    expect(groups[0]?.candidates.map((c) => c.row.line)).toEqual([4, 3]);
  });
});

describe("toImportRows", () => {
  test("never sends a row in a locked month, even if it was ticked before the month was settled", () => {
    const built = buildCandidates(
      [
        { row: debit(2, "2026-10-30", 1000), fingerprint: fp("a") },
        { row: debit(3, "2026-11-02", 2000), fingerprint: fp("b") },
      ],
      new Set(),
      (month) => (month === NOV ? "settled" : null),
    );
    const rows = toImportRows(built, {
      selected: new Set([fp("a"), fp("b")]),
      defaultSplit: "equal",
      splits: new Map(),
    });
    expect(rows.map((r) => r.fingerprint)).toEqual([fp("a")]);
    expect(selectionTotal(built, new Set([fp("a"), fp("b")]))).toEqual({ count: 1, amount: 1000 });
  });

  test("selected, non-duplicate rows with per-row split overrides", () => {
    const rows = toImportRows(CANDIDATES(), {
      selected: new Set([fp("a"), fp("b"), fp("c")]),
      defaultSplit: "income",
      splits: new Map([[fp("c"), "equal"]]),
    });
    expect(rows).toEqual([
      {
        date: parseDay("2026-10-30"),
        description: "Coop",
        amount: 1000,
        split: "income",
        fingerprint: fp("a"),
      },
      {
        date: parseDay("2026-11-05"),
        description: "Coop",
        amount: 3000,
        split: "equal",
        fingerprint: fp("c"),
      },
    ]);
  });
});

describe("pickPrompt", () => {
  const rows = [
    { row: debit(2, "2026-10-30", 1000), fingerprint: fp("a") },
    { row: debit(3, "2026-11-02", 2000), fingerprint: fp("b") },
  ];
  const lockedOctober = (month: typeof NOV): MonthLock | null =>
    month === parseMonth("2026-10") ? "settled" : null;

  test("asks to pick rows while some can be picked", () => {
    expect(pickPrompt(buildCandidates(rows, new Set(), lockedOctober), "Anna")).toBe(
      "Pick the rows you share with Anna.",
    );
  });

  test("says why nothing can be picked", () => {
    expect(
      pickPrompt(
        buildCandidates(rows, new Set(), () => "settled"),
        "Anna",
      ),
    ).toBe("Every row is in a settled month, so there's nothing to import.");
    expect(pickPrompt(buildCandidates(rows, new Set([fp("b")]), lockedOctober), "Anna")).toBe(
      "Every row is in a settled month or already imported, so there's nothing to import.",
    );
    expect(
      pickPrompt(
        buildCandidates(rows, new Set([fp("a"), fp("b")]), () => null),
        "Anna",
      ),
    ).toBe("Every row is already imported, so there's nothing to import.");
  });
});
