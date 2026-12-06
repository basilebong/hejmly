import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { parseDay, parseMonth } from "./calendar.ts";
import { type CsvRecord, MAX_CSV_BYTES, MAX_CSV_COLUMNS, parseCsv } from "./csv.ts";
import { type Fingerprint, FingerprintSchema } from "./fingerprint.ts";
import {
  affectedMonths,
  amountExample,
  assignColumn,
  candidateNote,
  checkFileSize,
  columnChoices,
  columnFor,
  dateOrderName,
  dateOrderQuestion,
  decimalExample,
  draftMapping,
  EMPTY_PICKS,
  fileProblemMessage,
  fileSizeLabel,
  filterCandidates,
  groupCheckState,
  headerChoices,
  importedMessage,
  importLimitMessage,
  mappingProblemMessage,
  paidBySentence,
  previewStatement,
  readStatement,
  roleOf,
  selectGroup,
  setAmountMode,
  setHeaderRow,
  skippedMessage,
  splitCandidate,
  splitCounts,
  toggleCandidate,
  unreadReason,
  unreadSummary,
  unselectableNote,
} from "./import-flow.ts";
import type { Candidate, CandidateState } from "./selection.ts";
import type { ColumnMapping } from "./statement.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const records = (text: string, delimiter = ","): CsvRecord[] => {
  const r = parseCsv(text, delimiter);
  if (r.kind === "err") throw new Error(r.error.kind);
  return r.value;
};

const fp = (c: string): Fingerprint => v.parse(FingerprintSchema, c.repeat(64));

const candidate = (
  c: string,
  date: string,
  amount: number,
  description = "Coop",
  state: CandidateState = { kind: "new" },
): Candidate => ({
  fingerprint: fp(c),
  state,
  row: { kind: "debit", line: 2, date: parseDay(date), description, amount },
});

const UBS = [
  "Account;CH93 0076 2011 6238 5295 7",
  "Holder;Basile Example",
  "",
  "Date;Description;Debit;Credit;Balance",
  "05.12.2026;TWINT *Café Henrici Zürich;12.40;;4000.00",
  "04.12.2026;Coop-2241 Zürich Oerlikon;87.15;;3912.85",
  "25.11.2026;Salary;;6000.00;9912.85",
  ";Total;99.55;6000.00;",
].join("\n");

const SIGNED = [
  "Date,Text,Amount",
  "05/12/2026,Migros,-1'299.00",
  "04/12/2026,Rent,-2150.00",
  "03/11/2026,Refund,30.00",
].join("\n");

const SIGNED_MAPPING: ColumnMapping = {
  headerRow: 0,
  date: 0,
  dateFormat: "DD/MM/YYYY",
  description: [1],
  amount: { kind: "signed", column: 2, outgoing: "negative" },
  decimal: ".",
};

describe("checkFileSize", () => {
  test("refuses files over the CSV limit before they are read", () => {
    expect(checkFileSize(MAX_CSV_BYTES)).toBeNull();
    expect(checkFileSize(MAX_CSV_BYTES + 1)).toEqual({ kind: "too_big", bytes: MAX_CSV_BYTES + 1 });
  });
});

describe("fileSizeLabel", () => {
  test("kilobytes below a megabyte, one decimal above", () => {
    expect(fileSizeLabel(200)).toBe("1 KB");
    expect(fileSizeLabel(48 * 1024)).toBe("48 KB");
    expect(fileSizeLabel(3.4 * 1024 * 1024)).toBe("3.4 MB");
    expect(fileSizeLabel(MAX_CSV_BYTES)).toBe("2 MB");
  });
});

describe("readStatement", () => {
  test("decodes, detects the delimiter and parses records", () => {
    const r = readStatement(bytes(UBS));
    if (r.kind === "err") throw new Error(r.error.kind);
    expect(r.value[2]?.cells).toEqual(["Date", "Description", "Debit", "Credit", "Balance"]);
    expect(r.value).toHaveLength(7);
  });

  test("an empty or blank file is empty", () => {
    expect(readStatement(new Uint8Array())).toEqual({ kind: "err", error: { kind: "empty" } });
    expect(readStatement(bytes("\n \n\r\n"))).toEqual({ kind: "err", error: { kind: "empty" } });
  });

  test("text without any table is not a CSV", () => {
    expect(readStatement(bytes("Dear customer\nhere is your statement\n"))).toEqual({
      kind: "err",
      error: { kind: "not_csv" },
    });
  });

  test("binary content is not a CSV", () => {
    expect(readStatement(new Uint8Array([0x25, 0x50, 0x00, 0x46]))).toEqual({
      kind: "err",
      error: { kind: "not_csv" },
    });
  });

  test("an oversized buffer is too big, with its size", () => {
    const big = new Uint8Array(MAX_CSV_BYTES + 1).fill(0x61);
    expect(readStatement(big)).toEqual({
      kind: "err",
      error: { kind: "too_big", bytes: MAX_CSV_BYTES + 1 },
    });
  });

  test("CSV structure errors keep their line", () => {
    expect(readStatement(bytes('a,b\n1,"open\n'))).toEqual({
      kind: "err",
      error: { kind: "unterminated_quote", line: 2 },
    });
    const wide = Array.from({ length: MAX_CSV_COLUMNS + 2 }, () => "x").join(",");
    expect(readStatement(bytes(`a,b\n${wide}\n`))).toEqual({
      kind: "err",
      error: { kind: "too_many_columns", line: 2 },
    });
  });
});

describe("fileProblemMessage", () => {
  test("says what went wrong and what to do, in plain words", () => {
    expect(fileProblemMessage({ kind: "too_big", bytes: 3.4 * 1024 * 1024 })).toBe(
      "This file is 3.4 MB. The limit is 2 MB. Export a shorter date range and try again.",
    );
    expect(fileProblemMessage({ kind: "not_csv" })).toBe(
      "This doesn't look like a CSV file. In your banking app, export the statement as CSV.",
    );
    expect(fileProblemMessage({ kind: "unreadable" })).toBe(
      "Couldn't read this file. Try exporting it again.",
    );
    expect(fileProblemMessage({ kind: "empty" })).toBe("This file is empty.");
    expect(fileProblemMessage({ kind: "too_many_rows" })).toBe(
      "This file has more than 5000 rows. Export a shorter date range and try again.",
    );
    expect(fileProblemMessage({ kind: "too_many_columns", line: 4 })).toBe(
      "Line 4 has more than 60 columns. This doesn't look like a bank statement.",
    );
    expect(fileProblemMessage({ kind: "cell_too_long", line: 9 })).toBe(
      "Line 9 has a value too long to read. Try exporting the file again.",
    );
    expect(fileProblemMessage({ kind: "unterminated_quote", line: 2 })).toBe(
      "A quote that opens on line 2 never closes. Try exporting the file again.",
    );
  });
});

describe("draftMapping", () => {
  test("uses the suggestion when the columns are recognised", () => {
    const m = draftMapping(records(UBS, ";"));
    expect(m).toEqual({
      headerRow: 2,
      date: 0,
      dateFormat: "DD.MM.YYYY",
      description: [1],
      amount: { kind: "split", debit: 2, credit: 3 },
      decimal: ".",
    });
  });

  test("a card statement where purchases are positive reads them as money out", () => {
    const m = draftMapping(
      records("Date,Description,Amount\n2026-12-01,Coop,12.40\n2026-12-02,Migros,5.00\n"),
    );
    expect(m.amount).toEqual({ kind: "signed", column: 2, outgoing: "positive" });
  });

  test("falls back to the first columns so the user can fix them", () => {
    const m = draftMapping(records("A,B,C\nx,y,z\n"));
    expect(m).toEqual({
      headerRow: 0,
      date: 0,
      dateFormat: "YYYY-MM-DD",
      description: [1],
      amount: { kind: "signed", column: 2, outgoing: "positive" },
      decimal: ".",
    });
  });
});

describe("draftMapping with a footer line", () => {
  test("finds the date column and format even when a total line has no date", () => {
    const m = draftMapping(
      records(
        "Text;Booked;Out\nCoop;05.12.2026;12.40\nMigros;04.12.2026;87.15\n;Total;99.55\n",
        ";",
      ),
    );
    expect(m.date).toBe(1);
    expect(m.dateFormat).toBe("DD.MM.YYYY");
    expect(m.description).toEqual([0]);
    expect(m.amount).toEqual({ kind: "signed", column: 2, outgoing: "positive" });
  });

  test("still asks the date order when a footer hides the ambiguity", () => {
    const footer = records("Date,Text,Amount\n05/12/2026,A,-1\nTotal,,-1\n");
    expect(dateOrderQuestion(footer, SIGNED_MAPPING)?.example).toBe("05/12/2026");
  });
});

describe("previewStatement", () => {
  const ubs = records(UBS, ";");
  const mapping = draftMapping(ubs);

  test("counts read rows, keeps debits and lists lines it couldn't read", () => {
    const p = previewStatement(ubs, mapping, 2);
    expect(p.read).toBe(3);
    expect(p.debits.map((d) => d.amount)).toEqual([1240, 8715]);
    expect(p.credits).toBe(1);
    expect(p.sample.map((r) => r.description)).toEqual([
      "TWINT *Café Henrici Zürich",
      "Coop-2241 Zürich Oerlikon",
      "Salary",
    ]);
    expect(p.unread).toEqual([
      { line: 8, problem: "date", label: "Total", text: "Total · 99.55 · 6000.00" },
    ]);
    expect(p.problem).toBeNull();
  });

  test("no rows read with these columns", () => {
    const p = previewStatement(ubs, { ...mapping, date: 1 }, 2);
    expect(p.problem).toEqual({ kind: "no_rows" });
  });

  test("only money coming in", () => {
    const out = records("Date,Text,Amount\n25/12/2026,A,-1.00\n24/12/2026,B,-2.00\n");
    const p = previewStatement(
      out,
      { ...SIGNED_MAPPING, amount: { kind: "signed", column: 2, outgoing: "positive" } },
      2,
    );
    expect(p.problem).toEqual({ kind: "no_debits", credits: 2, signed: true });
  });
});

describe("unread lines", () => {
  test("one reason per line, naming the line by its text", () => {
    expect(unreadReason({ line: 230, problem: "date", label: "Total", text: "" })).toBe(
      "Line 230 “Total” has no date.",
    );
    expect(unreadReason({ line: 231, problem: "amount", label: "Closing balance", text: "" })).toBe(
      "Line 231 “Closing balance” has no amount.",
    );
    expect(unreadReason({ line: 5, problem: "columns", label: "", text: "" })).toBe(
      "Line 5 has too few columns.",
    );
    expect(unreadReason({ line: 6, problem: "zero_amount", label: "Fee", text: "" })).toBe(
      "Line 6 “Fee” has an amount of zero.",
    );
    expect(unreadReason({ line: 7, problem: "description", label: "", text: "" })).toBe(
      "Line 7 has no description.",
    );
  });

  test("summary counts lines", () => {
    expect(unreadSummary(1)).toBe("1 line couldn't be read");
    expect(unreadSummary(7)).toBe("7 lines couldn't be read");
  });
});

describe("mappingProblemMessage", () => {
  test("spec copy", () => {
    expect(mappingProblemMessage({ kind: "no_rows" })).toBe(
      "No rows could be read with these columns. Check the header row and the date column.",
    );
    expect(mappingProblemMessage({ kind: "no_debits", credits: 34, signed: false })).toBe(
      "All 34 rows are money coming in. Only payments out can be imported.",
    );
    expect(mappingProblemMessage({ kind: "no_debits", credits: 1, signed: false })).toBe(
      "The only row is money coming in. Only payments out can be imported.",
    );
    expect(mappingProblemMessage({ kind: "no_debits", credits: 2, signed: true })).toBe(
      "All 2 rows are money coming in. Only payments out can be imported. If your bank shows payments as positive numbers, change “Money out looks like” below.",
    );
  });
});

describe("column and header choices", () => {
  const ubs = records(UBS, ";");

  test("each column with its name and two sample values", () => {
    expect(columnChoices(ubs, 2)).toEqual([
      { column: 0, name: "Date", samples: ["05.12.2026", "04.12.2026"] },
      {
        column: 1,
        name: "Description",
        samples: ["TWINT *Café Henrici Zürich", "Coop-2241 Zürich Oerlikon"],
      },
      { column: 2, name: "Debit", samples: ["12.40", "87.15"] },
      { column: 3, name: "Credit", samples: ["6000.00"] },
      { column: 4, name: "Balance", samples: ["4000.00", "3912.85"] },
    ]);
  });

  test("unnamed columns get a number", () => {
    expect(columnChoices(records(",x\n1,2\n"), 0).map((c) => c.name)).toEqual(["Column 1", "x"]);
  });

  test("the first lines as header candidates", () => {
    const choices = headerChoices(ubs);
    expect(choices[2]).toEqual({
      index: 2,
      line: 4,
      text: "Date · Description · Debit · Credit · Balance",
    });
    expect(headerChoices(ubs, 2)).toHaveLength(2);
  });
});

describe("assignColumn", () => {
  const signed = records(SIGNED);

  test("swaps with the role that held the column", () => {
    const m = assignColumn(signed, SIGNED_MAPPING, "description", 2);
    expect(m.description).toEqual([2]);
    expect(m.amount).toEqual({ kind: "signed", column: 1, outgoing: "negative" });
  });

  test("a new date column re-detects its format", () => {
    const iso = records("Text,Booked,Amount\nCoop,2026-12-05,-1.00\n");
    const m = assignColumn(
      iso,
      { ...SIGNED_MAPPING, date: 2, amount: { kind: "signed", column: 0, outgoing: "negative" } },
      "date",
      1,
    );
    expect(m.date).toBe(1);
    expect(m.dateFormat).toBe("YYYY-MM-DD");
  });

  test("a new amount column guesses which sign is money out", () => {
    const positive = records("Date,Text,Out,In\n2026-12-05,Coop,12.40,\n");
    const base: ColumnMapping = {
      headerRow: 0,
      date: 0,
      dateFormat: "YYYY-MM-DD",
      description: [1],
      amount: { kind: "signed", column: 3, outgoing: "negative" },
      decimal: ".",
    };
    expect(assignColumn(positive, base, "amount", 2).amount).toEqual({
      kind: "signed",
      column: 2,
      outgoing: "positive",
    });
  });

  test("roles that don't apply to the amount mode are ignored", () => {
    expect(assignColumn(signed, SIGNED_MAPPING, "debit", 1)).toBe(SIGNED_MAPPING);
  });

  test("columnFor and roleOf read the mapping both ways", () => {
    expect(columnFor(SIGNED_MAPPING, "amount")).toBe(2);
    expect(columnFor(SIGNED_MAPPING, "credit")).toBeNull();
    expect(roleOf(SIGNED_MAPPING, 1)).toBe("description");
    expect(roleOf(SIGNED_MAPPING, 7)).toBeNull();
  });
});

describe("setAmountMode", () => {
  const ubs = records(UBS, ";");
  const split = draftMapping(ubs);

  test("debit and credit → one column keeps the debit column, money out positive", () => {
    expect(setAmountMode(ubs, split, "signed").amount).toEqual({
      kind: "signed",
      column: 2,
      outgoing: "positive",
    });
  });

  test("one column → debit and credit picks the next unused money column", () => {
    const signed = setAmountMode(ubs, split, "signed");
    expect(setAmountMode(ubs, signed, "split").amount).toEqual({
      kind: "split",
      debit: 2,
      credit: 3,
    });
  });

  test("same mode is a no-op", () => {
    expect(setAmountMode(ubs, split, "split")).toBe(split);
  });
});

describe("setHeaderRow", () => {
  test("moves the header and re-detects the date format", () => {
    const shifted = records(
      "Booked,Text,Amount\n05.12.2026,Coop,-1.00\nDate,Text,Amount\n2026-12-05,Coop,-1.00\n",
    );
    const m = setHeaderRow(shifted, { ...SIGNED_MAPPING, dateFormat: "DD.MM.YYYY" }, 2);
    expect(m.headerRow).toBe(2);
    expect(m.dateFormat).toBe("YYYY-MM-DD");
  });
});

describe("dateOrderQuestion", () => {
  test("asks with a real date that reads differently each way", () => {
    const q = dateOrderQuestion(records("Date,Text,Amount\n05/05/2026,A,-1\n05/12/2026,B,-1\n"), {
      ...SIGNED_MAPPING,
      dateFormat: "DD/MM/YYYY",
    });
    expect(q).toEqual({
      example: "05/12/2026",
      options: [
        { format: "DD/MM/YYYY", day: parseDay("2026-12-05") },
        { format: "MM/DD/YYYY", day: parseDay("2026-05-12") },
      ],
    });
  });

  test("no question when only one order fits", () => {
    expect(
      dateOrderQuestion(records("Date,Text,Amount\n25/12/2026,A,-1\n"), SIGNED_MAPPING),
    ).toBeNull();
  });

  test("no question when every date reads the same both ways", () => {
    expect(
      dateOrderQuestion(records("Date,Text,Amount\n05/05/2026,A,-1\n"), SIGNED_MAPPING),
    ).toBeNull();
  });

  test("order names for the date sample", () => {
    expect(dateOrderName("DD/MM/YYYY")).toBe("day/month/year");
    expect(dateOrderName("MM/DD/YYYY")).toBe("month/day/year");
    expect(dateOrderName("YYYY-MM-DD")).toBe("year/month/day");
    expect(dateOrderName("DD.MM.YY")).toBe("day/month/year");
  });
});

describe("amount examples", () => {
  test("an unsigned amount from the file for the money-out chips", () => {
    expect(amountExample(records(SIGNED), SIGNED_MAPPING)).toBe("1'299.00");
    expect(amountExample(records("Date,Text,Amount\n"), SIGNED_MAPPING)).toBeNull();
  });

  test("an amount that shows the decimal mark", () => {
    expect(decimalExample(records("D,T,A\n1,x,12\n2,y,-3,50\n", ","), SIGNED_MAPPING)).toBeNull();
    expect(decimalExample(records("D;T;A\n1;x;12\n2;y;-3,50\n", ";"), SIGNED_MAPPING)).toBe(
      "-3,50",
    );
  });
});

describe("picks", () => {
  const a = candidate("a", "2026-12-05", 1240);
  const b = candidate("b", "2026-12-04", 8715);
  const dup = candidate("c", "2026-12-03", 500, "Coop", { kind: "duplicate" });
  const locked = candidate("d", "2026-11-03", 700, "Coop", { kind: "locked", lock: "settled" });

  test("rows start unchecked; ticking and unticking", () => {
    const on = toggleCandidate(EMPTY_PICKS, a, true);
    expect([...on.selected]).toEqual([a.fingerprint]);
    expect([...toggleCandidate(on, a, false).selected]).toEqual([]);
  });

  test("already imported rows and rows in settled months can't be ticked", () => {
    expect(toggleCandidate(EMPTY_PICKS, dup, true)).toBe(EMPTY_PICKS);
    expect(splitCandidate(EMPTY_PICKS, dup, "income")).toBe(EMPTY_PICKS);
    expect(toggleCandidate(EMPTY_PICKS, locked, true)).toBe(EMPTY_PICKS);
    expect(splitCandidate(EMPTY_PICKS, locked, "income")).toBe(EMPTY_PICKS);
  });

  test("choosing a split also ticks the row", () => {
    const p = splitCandidate(EMPTY_PICKS, a, "income");
    expect(p.selected.has(a.fingerprint)).toBe(true);
    expect(p.splits.get(a.fingerprint)).toBe("income");
  });

  test("select all only counts importable rows", () => {
    const group = [a, b, dup, locked];
    expect(groupCheckState(group, EMPTY_PICKS.selected)).toEqual({
      checked: false,
      selected: 0,
      selectable: 2,
    });
    const one = toggleCandidate(EMPTY_PICKS, a, true);
    expect(groupCheckState(group, one.selected).checked).toBe("indeterminate");
    const all = selectGroup(one, group, true);
    expect([...all.selected].sort()).toEqual([a.fingerprint, b.fingerprint]);
    expect(groupCheckState(group, all.selected)).toEqual({
      checked: true,
      selected: 2,
      selectable: 2,
    });
    expect(selectGroup(all, group, false).selected.size).toBe(0);
  });

  test("a group of only imported rows is unchecked", () => {
    expect(groupCheckState([dup], new Set()).checked).toBe(false);
  });

  test("split counts follow per-row choices over the usual split", () => {
    const p = splitCandidate(
      toggleCandidate(toggleCandidate(EMPTY_PICKS, a, true), b, true),
      b,
      "income",
    );
    expect(splitCounts([a, b, dup, locked], { ...p, defaultSplit: "equal" })).toEqual({
      equal: 1,
      income: 1,
    });
  });

  test("says why a row can't be picked", () => {
    const name = (m: string) => m;
    expect(candidateNote(a, name)).toBeNull();
    expect(candidateNote(dup, name)).toBe("Already imported");
    expect(candidateNote(locked, name)).toBe("In settled 2026-11");
    expect(
      candidateNote(
        candidate("e", "2026-10-03", 1, "Coop", { kind: "locked", lock: "archived" }),
        name,
      ),
    ).toBe("In settled 2026-10");
  });

  test("a month with nothing to pick says why", () => {
    expect(unselectableNote([dup])).toBe("Already imported");
    expect(unselectableNote([locked])).toBe("Settled");
    expect(unselectableNote([dup, locked])).toBe("Imported or settled");
  });

  test("paid-by line skips empty splits", () => {
    expect(paidBySentence("you", { equal: 2, income: 2 })).toBe(
      "Paid by you · 2 × 50/50 · 2 × by salary",
    );
    expect(paidBySentence("Anna", { equal: 0, income: 3 })).toBe("Paid by Anna · 3 × by salary");
    expect(paidBySentence("you", { equal: 0, income: 0 })).toBe("Paid by you");
  });
});

describe("filterCandidates", () => {
  const list = [
    candidate("a", "2026-12-05", 8715, "Coop-2241 Zürich"),
    candidate("b", "2026-12-04", 1240, "TWINT *Café"),
    candidate("c", "2026-12-03", 5, "Fee"),
  ];

  test("matches description, case-insensitively", () => {
    expect(filterCandidates(list, "  coop ", 2).map((c) => c.fingerprint)).toEqual([fp("a")]);
  });

  test("matches the amount with either decimal mark", () => {
    expect(filterCandidates(list, "87", 2).map((c) => c.fingerprint)).toEqual([fp("a")]);
    expect(filterCandidates(list, "12,4", 2).map((c) => c.fingerprint)).toEqual([fp("b")]);
    expect(filterCandidates(list, "0.05", 2).map((c) => c.fingerprint)).toEqual([fp("c")]);
  });

  test("an empty query keeps everything", () => {
    expect(filterCandidates(list, " ", 2)).toHaveLength(3);
  });
});

describe("import messages", () => {
  test("blocks more rows than one import takes", () => {
    expect(importLimitMessage(500)).toBeNull();
    expect(importLimitMessage(612)).toBe(
      "You picked 612 rows. Import at most 500 at a time: untick some, import them, then import the file again for the rest.",
    );
  });

  test("months touched by the import, oldest first", () => {
    expect(
      affectedMonths([
        { date: parseDay("2026-12-01") },
        { date: parseDay("2026-10-30") },
        { date: parseDay("2026-12-05") },
      ]),
    ).toEqual([parseMonth("2026-10"), parseMonth("2026-12")]);
  });

  test("success sentence names the months", () => {
    const name = (m: string): string => (m === "2026-12" ? "December" : "October");
    expect(importedMessage(4, [parseMonth("2026-12")], name)).toBe(
      "Imported 4 expenses into December",
    );
    expect(importedMessage(1, [parseMonth("2026-10"), parseMonth("2026-12")], name)).toBe(
      "Imported 1 expense into October and December",
    );
  });

  test("skipped sentence", () => {
    expect(skippedMessage(1)).toBe("1 row was already there and was skipped.");
    expect(skippedMessage(2)).toBe("2 rows were already there and were skipped.");
  });
});
