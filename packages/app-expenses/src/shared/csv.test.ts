import { describe, expect, test } from "bun:test";
import {
  dataRecords,
  decodeCsv,
  detectDelimiter,
  detectHeaderRow,
  headerCells,
  isLabelRow,
  MAX_CSV_BYTES,
  MAX_CSV_CELL,
  MAX_CSV_COLUMNS,
  MAX_CSV_ROWS,
  parseCsv,
} from "./csv.ts";

const cells = (text: string, delimiter = ",") => {
  const r = parseCsv(text, delimiter);
  if (r.kind === "err") throw new Error(r.error.kind);
  return r.value.map((rec) => rec.cells);
};

describe("parseCsv", () => {
  test("splits records and fields", () => {
    expect(cells("a,b\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("handles CRLF, CR and a trailing newline", () => {
    expect(cells("a,b\r\nc,d\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(cells("a,b\rc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("quoted fields keep delimiters, newlines and escaped quotes", () => {
    expect(cells('"a,1","say ""hi""","multi\nline"\nx,y,z')).toEqual([
      ["a,1", 'say "hi"', "multi\nline"],
      ["x", "y", "z"],
    ]);
  });

  test("a quote inside an unquoted field is literal", () => {
    expect(cells('5" screen,b')).toEqual([['5" screen', "b"]]);
  });

  test("other delimiters", () => {
    expect(cells("a;b;c", ";")).toEqual([["a", "b", "c"]]);
    expect(cells("a\tb", "\t")).toEqual([["a", "b"]]);
  });

  test("skips blank lines and records the starting line of each record", () => {
    const r = parseCsv('a,b\n\n"x\ny",z\nlast,1', ",");
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") expect(r.value.map((rec) => rec.line)).toEqual([1, 3, 5]);
  });

  test("an unterminated quote is an error, with the line it started on", () => {
    expect(parseCsv('a,b\n"open,c', ",")).toEqual({
      kind: "err",
      error: { kind: "unterminated_quote", line: 2 },
    });
  });

  test("refuses files beyond the row, column and cell limits", () => {
    const rows = Array.from({ length: MAX_CSV_ROWS + 1 }, () => "a").join("\n");
    expect(parseCsv(rows, ",")).toEqual({ kind: "err", error: { kind: "too_many_rows" } });

    const wide = Array.from({ length: MAX_CSV_COLUMNS + 1 }, () => "a").join(",");
    expect(parseCsv(wide, ",")).toEqual({
      kind: "err",
      error: { kind: "too_many_columns", line: 1 },
    });

    const long = `ok\n${"x".repeat(MAX_CSV_CELL + 1)}`;
    expect(parseCsv(long, ",")).toEqual({ kind: "err", error: { kind: "cell_too_long", line: 2 } });
  });
});

describe("decodeCsv", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  test("UTF-8, stripping a BOM", () => {
    const utf8 = new TextEncoder().encode("﻿Café,1");
    expect(decodeCsv(utf8)).toEqual({ kind: "ok", value: "Café,1" });
  });

  test("falls back to Windows-1252 for bytes that are not valid UTF-8", () => {
    expect(decodeCsv(bytes(0x43, 0x61, 0x66, 0xe9, 0x80))).toEqual({ kind: "ok", value: "Café€" });
  });

  test("UTF-16 LE with BOM (Excel 'Unicode text')", () => {
    expect(decodeCsv(bytes(0xff, 0xfe, 0x61, 0x00, 0x09, 0x00, 0x62, 0x00))).toEqual({
      kind: "ok",
      value: "a\tb",
    });
  });

  test("rejects binary content and oversized files", () => {
    expect(decodeCsv(bytes(0x50, 0x4b, 0x03, 0x04, 0x00, 0x00))).toEqual({
      kind: "err",
      error: { kind: "not_text" },
    });
    expect(decodeCsv(new Uint8Array(MAX_CSV_BYTES + 1))).toEqual({
      kind: "err",
      error: { kind: "too_large" },
    });
  });
});

describe("detectDelimiter", () => {
  test("on a tie, the delimiter that gives more columns wins", () => {
    expect(detectDelimiter("02.01.2026;Coffee;-3,50\n03.01.2026;Tea;-2,10")).toBe(";");
  });

  test("picks the delimiter that gives a consistent table", () => {
    expect(
      detectDelimiter("Date;Text;Amount\n01.11.2026;Coop;-12,50\n02.11.2026;Migros;-3,20"),
    ).toBe(";");
    expect(detectDelimiter("Date,Text,Amount\n2026-11-01,Coop,-12.50")).toBe(",");
    expect(detectDelimiter("Date\tText\n2026-11-01\tCoop")).toBe("\t");
  });

  test("ignores delimiters inside quotes", () => {
    expect(detectDelimiter('"a;b";"c;d"\n"e;f";"g;h"')).toBe(";");
    expect(detectDelimiter('a,"x;y;z"\nb,"x;y;z"')).toBe(",");
  });

  test("defaults to comma when nothing splits", () => {
    expect(detectDelimiter("just one column\nanother")).toBe(",");
  });
});

describe("detectHeaderRow", () => {
  test("skips account metadata lines above the real header", () => {
    const r = parseCsv(
      "Account;CH93 0076 2011 6238 5295 7\nPeriod;01.11.2026 - 30.11.2026\n\nDate;Text;Debit;Credit\n01.11.2026;Coop;12.50;\n02.11.2026;Salary;;5000.00",
      ";",
    );
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") expect(detectHeaderRow(r.value)).toBe(2);
  });

  test("the first row when the file starts with its header", () => {
    const r = parseCsv("Date,Text,Amount\n2026-11-01,Coop,-12.50", ",");
    if (r.kind === "ok") expect(detectHeaderRow(r.value)).toBe(0);
  });

  test("a padded preamble line loses to the header with more column names", () => {
    const r = parseCsv(
      "Kontoinhaber;Max Muster;;\nDatum;Text;Belastung;Gutschrift\n01.11.2026;Coop;12,50;\n02.11.2026;Lohn;;5000,00",
      ";",
    );
    if (r.kind === "err") throw new Error(r.error.kind);
    expect(detectHeaderRow(r.value)).toBe(1);
  });

  test("no header line when every row is a transaction", () => {
    const r = parseCsv(
      "2026-11-01,Rent Acme,-1800.00\n2026-11-02,Coop,-12.50\n2026-11-03,Migros,-7.20",
      ",",
    );
    if (r.kind === "err") throw new Error(r.error.kind);
    expect(detectHeaderRow(r.value)).toBeNull();
    expect(dataRecords(r.value, null).map((x) => x.cells[1])).toEqual([
      "Rent Acme",
      "Coop",
      "Migros",
    ]);
    expect(headerCells(r.value, null)).toEqual([]);
  });

  test("a row whose cells all carry letters is still a transaction if one holds an account number", () => {
    const r = parseCsv("IBAN,CH93 0076 2011 6238 5295 7,EUR\nRent,Acme,-1800.00", ",");
    if (r.kind === "err") throw new Error(r.error.kind);
    expect(detectHeaderRow(r.value)).toBeNull();
  });
});

describe("isLabelRow", () => {
  test("column names are labels; dates, amounts and account numbers are not", () => {
    expect(isLabelRow(["Date", "Text", "Betrag (CHF)", ""])).toBe(true);
    expect(isLabelRow(["Einkauf vom 30.10", "Total"])).toBe(true);
    expect(isLabelRow(["01.11.2026", "Coop"])).toBe(false);
    expect(isLabelRow(["IBAN", "CH93 0076 2011 6238 5295 7"])).toBe(false);
    expect(isLabelRow(["", ""])).toBe(false);
  });
});
