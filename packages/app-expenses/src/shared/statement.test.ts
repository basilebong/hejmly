import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { parseDay } from "./calendar.ts";
import { parseCsv } from "./csv.ts";
import {
  applyMapping,
  type ColumnMapping,
  ColumnMappingSchema,
  detectDateFormats,
  detectDecimal,
  headerSignature,
  isMoneyColumn,
  parseBankDate,
  suggestMapping,
} from "./statement.ts";

const records = (text: string, delimiter = ",") => {
  const r = parseCsv(text, delimiter);
  if (r.kind === "err") throw new Error(r.error.kind);
  return r.value;
};

describe("parseBankDate", () => {
  test("each supported format", () => {
    expect(parseBankDate("2026-11-03", "YYYY-MM-DD")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("03.11.2026", "DD.MM.YYYY")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("3.11.2026", "DD.MM.YYYY")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("03.11.26", "DD.MM.YY")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("03/11/2026", "DD/MM/YYYY")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("11/03/2026", "MM/DD/YYYY")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("03-11-2026", "DD-MM-YYYY")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("2026/11/03", "YYYY/MM/DD")).toBe(parseDay("2026-11-03"));
  });

  test("ignores a trailing time", () => {
    expect(parseBankDate("2026-11-03 14:22:01", "YYYY-MM-DD")).toBe(parseDay("2026-11-03"));
    expect(parseBankDate("2026-11-03T14:22:01Z", "YYYY-MM-DD")).toBe(parseDay("2026-11-03"));
  });

  test("rejects impossible or mismatching dates", () => {
    expect(parseBankDate("31.02.2026", "DD.MM.YYYY")).toBeNull();
    expect(parseBankDate("2026-11-03", "DD.MM.YYYY")).toBeNull();
    expect(parseBankDate("", "YYYY-MM-DD")).toBeNull();
  });
});

describe("detectDateFormats", () => {
  test("unambiguous European dates", () => {
    expect(detectDateFormats(["13.11.2026", "01.12.2026"])).toEqual(["DD.MM.YYYY"]);
  });

  test("ambiguous slashes keep both candidates; a day above 12 settles it", () => {
    expect(detectDateFormats(["03/04/2026", "05/06/2026"])).toEqual(["DD/MM/YYYY", "MM/DD/YYYY"]);
    expect(detectDateFormats(["03/04/2026", "25/06/2026"])).toEqual(["DD/MM/YYYY"]);
  });

  test("blank cells are ignored; no values means no format", () => {
    expect(detectDateFormats(["", "2026-11-03"])).toEqual(["YYYY-MM-DD"]);
    expect(detectDateFormats(["", "  "])).toEqual([]);
  });
});

describe("isMoneyColumn", () => {
  test("most non-blank cells are amounts; a stray label is tolerated", () => {
    expect(isMoneyColumn(["-1.00", "2.50", "", "3.00", "4.00", "n/a"], ".")).toBe(true);
    expect(isMoneyColumn(["-1.00", "x", "y"], ".")).toBe(false);
    expect(isMoneyColumn(["", " "], ".")).toBe(false);
  });
});

describe("detectDecimal", () => {
  test("comma when amounts end in ,dd and none in .dd", () => {
    expect(detectDecimal(["-12,50", "1.234,00"])).toBe(",");
    expect(detectDecimal(["-12.50", "1,234.00"])).toBe(".");
    expect(detectDecimal(["12", ""])).toBe(".");
  });
});

const SIGNED = records(
  "Date,Text,Amount\n2026-11-01,Coop Pronto,-12.50\n2026-11-02,Salary,5000.00\n2026-11-03,  IKEA ‮drawer ,-1'299.00\n2026-11-04,Broken,abc\n31.11.2026,Bad date,-1.00\n2026-11-05,,-1.00\n2026-11-06,Zero,0.00\n2026-11-07",
);

const SIGNED_MAPPING: ColumnMapping = {
  headerRow: 0,
  date: 0,
  dateFormat: "YYYY-MM-DD",
  description: [1],
  amount: { kind: "signed", column: 2, outgoing: "negative" },
  decimal: ".",
};

describe("applyMapping", () => {
  test("signed amounts: money out is a debit, money in a credit, problems are reported", () => {
    expect(applyMapping(SIGNED, SIGNED_MAPPING, 2)).toEqual([
      {
        kind: "debit",
        line: 2,
        date: parseDay("2026-11-01"),
        description: "Coop Pronto",
        amount: 1250,
      },
      {
        kind: "credit",
        line: 3,
        date: parseDay("2026-11-02"),
        description: "Salary",
        amount: 500000,
      },
      {
        kind: "debit",
        line: 4,
        date: parseDay("2026-11-03"),
        description: "IKEA drawer",
        amount: 129900,
      },
      { kind: "invalid", line: 5, problem: "amount" },
      { kind: "invalid", line: 6, problem: "date" },
      { kind: "invalid", line: 7, problem: "description" },
      { kind: "invalid", line: 8, problem: "zero_amount" },
      { kind: "invalid", line: 9, problem: "columns" },
    ]);
  });

  test("a date the app can't store is unreadable here, not a failed import later", () => {
    const rows = records("d,t,a\n1999-12-31,Old,-1.00\n2100-01-01,Future,-1.00");
    expect(applyMapping(rows, { ...SIGNED_MAPPING, headerRow: 0 }, 2)).toEqual([
      { kind: "invalid", line: 2, problem: "date" },
      { kind: "invalid", line: 3, problem: "date" },
    ]);
  });

  test("banks that show money out as positive", () => {
    const rows = records("d,t,a\n2026-11-01,Coop,12.50\n2026-11-02,Refund,-3.00");
    const out = applyMapping(
      rows,
      {
        ...SIGNED_MAPPING,
        amount: { kind: "signed", column: 2, outgoing: "positive" },
      },
      2,
    );
    expect(out.map((r) => r.kind)).toEqual(["debit", "credit"]);
  });

  test("separate debit and credit columns; a zero in the other column is empty", () => {
    const rows = records(
      "Date;Text;Debit;Credit\n01.11.2026;Coop;12,50;\n02.11.2026;Salary;0,00;5000,00\n03.11.2026;Both;1,00;2,00\n04.11.2026;Neither;;",
      ";",
    );
    const out = applyMapping(
      rows,
      {
        headerRow: 0,
        date: 0,
        dateFormat: "DD.MM.YYYY",
        description: [1],
        amount: { kind: "split", debit: 2, credit: 3 },
        decimal: ",",
      },
      2,
    );
    expect(out).toEqual([
      { kind: "debit", line: 2, date: parseDay("2026-11-01"), description: "Coop", amount: 1250 },
      {
        kind: "credit",
        line: 3,
        date: parseDay("2026-11-02"),
        description: "Salary",
        amount: 500000,
      },
      { kind: "invalid", line: 4, problem: "amount" },
      { kind: "invalid", line: 5, problem: "zero_amount" },
    ]);
  });

  test("joins several description columns and caps the length", () => {
    const rows = records(`d,a,b,amt\n2026-11-01,Card payment,${"x".repeat(300)},-1.00`);
    const [row] = applyMapping(
      rows,
      {
        ...SIGNED_MAPPING,
        description: [1, 2],
        amount: { kind: "signed", column: 3, outgoing: "negative" },
      },
      2,
    );
    expect(row?.kind).toBe("debit");
    if (row?.kind === "debit") {
      expect(row.description.startsWith("Card payment · xxx")).toBe(true);
      expect([...row.description].length).toBe(200);
    }
  });

  test("rows above and at the header are not data", () => {
    const rows = records("meta,1,2\nDate,Text,Amount\n2026-11-01,Coop,-1.00");
    expect(applyMapping(rows, { ...SIGNED_MAPPING, headerRow: 1 }, 2)).toHaveLength(1);
  });
});

describe("suggestMapping", () => {
  test("guesses columns from common header names in several languages", () => {
    const rows = records(
      "Konto;CH93\n\nBuchungsdatum;Valuta;Buchungstext;Belastung;Gutschrift;Saldo\n01.11.2026;01.11.2026;Coop;12,50;;1000,00\n02.11.2026;02.11.2026;Lohn;;5000,00;6000,00",
      ";",
    );
    expect(suggestMapping(rows)).toEqual({
      headerRow: 1,
      date: 0,
      dateFormat: "DD.MM.YYYY",
      description: [2],
      amount: { kind: "split", debit: 3, credit: 4 },
      decimal: ",",
    });
  });

  test("a file without a header line keeps its first transaction", () => {
    const rows = records(
      "2026-11-01,Rent Acme,-1800.00\n2026-11-02,Coop,-12.50\n2026-11-03,Migros,-7.20",
    );
    const mapping = suggestMapping(rows);
    expect(mapping).toEqual({
      headerRow: null,
      date: 0,
      dateFormat: "YYYY-MM-DD",
      description: [1],
      amount: { kind: "signed", column: 2, outgoing: "negative" },
      decimal: ".",
    });
    if (mapping === null) return;
    expect(applyMapping(rows, mapping, 2).map((r) => r.line)).toEqual([1, 2, 3]);
  });

  test("the description is a column with words, not a column of markers", () => {
    const rows = records(
      '"01/02/2026","-1500.00","*","","RENT ACME"\n"01/15/2026","-80.00","*","","CITY POWER"',
    );
    expect(suggestMapping(rows)?.description).toEqual([4]);
  });

  test("a dotted number inside a description does not decide the decimal separator", () => {
    const rows = records(
      "Datum;Text;Betrag\n01.11.2026;Einkauf vom 30.10;-12,50\n02.11.2026;Migros;-7,20",
      ";",
    );
    expect(suggestMapping(rows)).toEqual({
      headerRow: 0,
      date: 0,
      dateFormat: "DD.MM.YYYY",
      description: [1],
      amount: { kind: "signed", column: 2, outgoing: "negative" },
      decimal: ",",
    });
  });

  test("signed single amount column", () => {
    const rows = records("Date,Description,Amount,Balance\n2026-11-01,Coop,-12.50,100.00");
    expect(suggestMapping(rows)).toEqual({
      headerRow: 0,
      date: 0,
      dateFormat: "YYYY-MM-DD",
      description: [1],
      amount: { kind: "signed", column: 2, outgoing: "negative" },
      decimal: ".",
    });
  });

  test("a footer line such as a total doesn't hide the date and amount columns", () => {
    const rows = records(
      "Date,Description,Amount\n2026-11-01,Coop,-12.50\n2026-11-02,Migros,-8.00\n2026-11-03,SBB,-30.00\n2026-11-04,Denner,-4.20\nTotal,,-54.70",
    );
    expect(suggestMapping(rows)).toEqual({
      headerRow: 0,
      date: 0,
      dateFormat: "YYYY-MM-DD",
      description: [1],
      amount: { kind: "signed", column: 2, outgoing: "negative" },
      decimal: ".",
    });
  });

  test("returns null when it cannot find a date and an amount", () => {
    expect(suggestMapping(records("a,b\nx,y"))).toBeNull();
  });
});

describe("ColumnMappingSchema", () => {
  test("validates a stored mapping (local storage is untrusted)", () => {
    expect(v.is(ColumnMappingSchema, SIGNED_MAPPING)).toBe(true);
    expect(v.is(ColumnMappingSchema, { ...SIGNED_MAPPING, date: -1 })).toBe(false);
    expect(v.is(ColumnMappingSchema, { ...SIGNED_MAPPING, description: [] })).toBe(false);
    expect(v.is(ColumnMappingSchema, { ...SIGNED_MAPPING, dateFormat: "YYYY" })).toBe(false);
  });
});

describe("headerSignature", () => {
  test("is stable across whitespace and case, and differs between layouts", () => {
    expect(headerSignature([" Date", "Amount "])).toBe(headerSignature(["date", "AMOUNT"]));
    expect(headerSignature(["Date", "Amount"])).not.toBe(headerSignature(["Amount", "Date"]));
  });
});
