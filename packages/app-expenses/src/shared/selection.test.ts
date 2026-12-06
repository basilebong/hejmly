import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { parseDay, parseMonth } from "./calendar.ts";
import { type Fingerprint, FingerprintSchema } from "./fingerprint.ts";
import {
  buildCandidates,
  type Candidate,
  groupByMonth,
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
  );

describe("buildCandidates", () => {
  test("marks rows already imported", () => {
    expect(CANDIDATES().map((c) => [c.fingerprint, c.duplicate])).toEqual([
      [fp("a"), false],
      [fp("b"), true],
      [fp("c"), false],
    ]);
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
