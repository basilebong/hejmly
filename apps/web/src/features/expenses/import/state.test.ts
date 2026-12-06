import { describe, expect, test } from "bun:test";
import {
  buildCandidates,
  type ColumnMapping,
  type CsvRecord,
  type Fingerprint,
  FingerprintSchema,
  parseCsv,
  parseDay,
} from "@hejmly/app-expenses/shared";
import { parseUserId } from "@hejmly/core/shared";
import * as v from "valibot";

import { type ImportAction, type ImportState, INITIAL_IMPORT, importReducer } from "./state.ts";

const records = (text: string): CsvRecord[] => {
  const r = parseCsv(text, ",");
  if (r.kind === "err") throw new Error(r.error.kind);
  return r.value;
};

const FILE = records("Date,Text,Amount\n2026-12-05,Coop,-12.40\n2026-12-04,Migros,-5.00\n");

const SAVED: ColumnMapping = {
  headerRow: 0,
  date: 0,
  dateFormat: "YYYY-MM-DD",
  description: [1],
  amount: { kind: "signed", column: 2, outgoing: "negative" },
  decimal: ".",
};

const run = (...actions: ImportAction[]): ImportState =>
  actions.reduce(importReducer, INITIAL_IMPORT);

const reading: ImportAction = { kind: "file_reading", name: "s.csv", size: 120, token: 1 };
const read: ImportAction = {
  kind: "file_read",
  token: 1,
  result: { kind: "ok", value: FILE },
};

const fp = (c: string): Fingerprint => v.parse(FingerprintSchema, c.repeat(64));

describe("importReducer", () => {
  test("starts on step 1 with nothing chosen and 50/50 as the usual split", () => {
    expect(INITIAL_IMPORT.step).toEqual({ kind: "choose" });
    expect(INITIAL_IMPORT.file).toBeNull();
    expect(INITIAL_IMPORT.owner).toBeNull();
    expect(INITIAL_IMPORT.split).toBe("equal");
  });

  test("a read result only lands for the file being read", () => {
    const stale = run(reading, { kind: "file_reading", name: "b.csv", size: 9, token: 2 }, read);
    expect(stale.file).toEqual({ kind: "reading", name: "b.csv", size: 9, token: 2 });
    expect(run(reading, read).file).toEqual({
      kind: "ready",
      name: "s.csv",
      size: 120,
      records: FILE,
    });
  });

  test("a failed read becomes a problem", () => {
    const s = run(reading, {
      kind: "file_read",
      token: 1,
      result: { kind: "err", error: { kind: "empty" } },
    });
    expect(s.file).toEqual({
      kind: "problem",
      name: "s.csv",
      size: 120,
      problem: { kind: "empty" },
    });
  });

  test("a known layout that reads rows skips straight to step 3", () => {
    const s = run(reading, read, { kind: "start", saved: SAVED, digits: 2 });
    expect(s.step).toMatchObject({ kind: "pick", debits: null });
    expect(s.remembered).toBe(true);
    expect(s.mapping).toEqual(SAVED);
  });

  test("a known layout that reads nothing goes to step 2 instead", () => {
    const s = run(reading, read, { kind: "start", saved: { ...SAVED, date: 1 }, digits: 2 });
    expect(s.step.kind).toBe("columns");
    expect(s.remembered).toBe(false);
  });

  test("a known layout that leaves any line unread goes to step 2, where the lines show", () => {
    const us = records(
      "Date,Text,Amount\n01/02/2026,Rent,-1500.00\n01/15/2026,Power,-80.00\n01/31/2026,Water,-40.00\n",
    );
    const s = run(
      reading,
      { kind: "file_read", token: 1, result: { kind: "ok", value: us } },
      { kind: "start", saved: { ...SAVED, dateFormat: "DD/MM/YYYY" }, digits: 2 },
    );
    expect(s.step.kind).toBe("columns");
    expect(s.remembered).toBe(false);
    expect(s.mapping?.dateFormat).toBe("MM/DD/YYYY");
  });

  test("a known layout is not trusted to settle an ambiguous day/month order", () => {
    const ambiguous = records(
      "Date,Text,Amount\n01/02/2026,Rent,-1500.00\n01/05/2026,Power,-80.00\n",
    );
    const s = run(
      reading,
      { kind: "file_read", token: 1, result: { kind: "ok", value: ambiguous } },
      { kind: "start", saved: { ...SAVED, dateFormat: "DD/MM/YYYY" }, digits: 2 },
    );
    expect(s.step.kind).toBe("columns");
    expect(s.remembered).toBe(false);
  });

  test("an unknown layout goes to step 2 with a suggested mapping", () => {
    const s = run(reading, read, { kind: "start", saved: null, digits: 2 });
    expect(s.step.kind).toBe("columns");
    expect(s.mapping?.amount).toEqual({ kind: "signed", column: 2, outgoing: "negative" });
  });

  test("start without a readable file does nothing", () => {
    expect(run(reading, { kind: "start", saved: SAVED, digits: 2 }).step.kind).toBe("choose");
  });

  test("back keeps the column choices; a new file drops them", () => {
    const edited = run(
      reading,
      read,
      { kind: "start", saved: null, digits: 2 },
      {
        kind: "mapping",
        mapping: { ...SAVED, description: [2] },
      },
    );
    const back = importReducer(edited, { kind: "back" });
    expect(back.step.kind).toBe("choose");
    const again = importReducer(back, { kind: "start", saved: SAVED, digits: 2 });
    expect(again.step.kind).toBe("columns");
    expect(again.mapping?.description).toEqual([2]);
    expect(importReducer(back, reading).mapping).toBeNull();
  });

  test("back from step 3 returns to step 2, or step 1 when the columns were remembered", () => {
    const fromColumns = run(
      reading,
      read,
      { kind: "start", saved: null, digits: 2 },
      {
        kind: "columns_done",
      },
    );
    expect(fromColumns.step.kind).toBe("pick");
    expect(importReducer(fromColumns, { kind: "back" }).step.kind).toBe("columns");
    const remembered = run(reading, read, { kind: "start", saved: SAVED, digits: 2 });
    expect(importReducer(remembered, { kind: "back" }).step.kind).toBe("choose");
  });

  test("change columns leaves step 3 for step 2 and forgets it was remembered", () => {
    const s = run(
      reading,
      read,
      { kind: "start", saved: SAVED, digits: 2 },
      {
        kind: "change_columns",
      },
    );
    expect(s.step.kind).toBe("columns");
    expect(s.remembered).toBe(false);
  });

  test("fingerprints only land for the mapping they were computed from", () => {
    const s = run(reading, read, { kind: "start", saved: SAVED, digits: 2 });
    const row = {
      kind: "debit" as const,
      line: 2,
      date: parseDay("2026-12-05"),
      description: "Coop",
      amount: 1240,
    };
    const debits = [{ row, fingerprint: fp("a") }];
    expect(
      importReducer(s, { kind: "fingerprinted", mapping: { ...SAVED }, debits }).step,
    ).toMatchObject({ debits: null });
    expect(
      importReducer(s, { kind: "fingerprinted", mapping: s.mapping ?? SAVED, debits }).step,
    ).toMatchObject({ debits });
  });

  test("row picks: tick, split (which ticks), select a group", () => {
    const start = run(reading, read, { kind: "start", saved: SAVED, digits: 2 });
    const [a, b] = buildCandidates(
      [
        {
          row: {
            kind: "debit",
            line: 2,
            date: parseDay("2026-12-05"),
            description: "A",
            amount: 1,
          },
          fingerprint: fp("a"),
        },
        {
          row: {
            kind: "debit",
            line: 3,
            date: parseDay("2026-12-04"),
            description: "B",
            amount: 2,
          },
          fingerprint: fp("b"),
        },
      ],
      new Set(),
      () => null,
    );
    if (a === undefined || b === undefined) throw new Error("fixture");
    const picked = [
      { kind: "toggle", candidate: a, checked: true },
      { kind: "split_row", candidate: b, split: "income" },
    ] satisfies ImportAction[];
    const s = picked.reduce(importReducer, start);
    if (s.step.kind !== "pick") throw new Error("not on step 3");
    expect([...s.step.picks.selected]).toEqual([fp("a"), fp("b")]);
    expect(s.step.picks.splits.get(fp("b"))).toBe("income");
    const none = importReducer(s, { kind: "select_group", candidates: [a, b], checked: false });
    if (none.step.kind !== "pick") throw new Error("not on step 3");
    expect(none.step.picks.selected.size).toBe(0);
  });

  test("owner, usual split and the 'tried to continue' flag", () => {
    const anna = parseUserId("u_anna");
    const s = run(
      { kind: "owner", owner: anna },
      { kind: "split", split: "income" },
      {
        kind: "tried",
      },
    );
    expect(s.owner).toBe(anna);
    expect(s.split).toBe("income");
    expect(s.tried).toBe(true);
  });
});
