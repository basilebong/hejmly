import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import {
  CreateExpenseInputSchema,
  DescriptionSchema,
  ImportInputSchema,
  InputMonthSchema,
  MAX_IMPORT_ROWS,
  SalaryInputSchema,
  SettleAllInputSchema,
  SettleInputSchema,
  UpdateExpenseInputSchema,
} from "./validation.ts";

const FP = "a".repeat(64);
const FP2 = "b".repeat(64);

const expense = {
  date: "2026-11-03",
  description: "IKEA sofa",
  amount: 129900,
  paidBy: "u_a",
  split: "equal",
};

describe("DescriptionSchema", () => {
  test("cleans the text the same way on every boundary", () => {
    expect(v.parse(DescriptionSchema, "  IKEA‮  sofa ")).toBe("IKEA sofa");
  });

  test("refuses blanks and anything longer than 200 characters after cleaning", () => {
    expect(v.is(DescriptionSchema, " ​ ")).toBe(false);
    expect(v.is(DescriptionSchema, "x".repeat(201))).toBe(false);
    expect(v.is(DescriptionSchema, "x".repeat(5000))).toBe(false);
  });
});

describe("CreateExpenseInputSchema", () => {
  test("accepts a well-formed expense", () => {
    expect(v.is(CreateExpenseInputSchema, expense)).toBe(true);
  });

  test("refuses zero, negative, fractional and string amounts", () => {
    for (const amount of [0, -1, 1.5, "100"]) {
      expect(v.is(CreateExpenseInputSchema, { ...expense, amount })).toBe(false);
    }
  });

  test("refuses unknown splits, impossible dates and dates outside 2000-2099", () => {
    expect(v.is(CreateExpenseInputSchema, { ...expense, split: "thirds" })).toBe(false);
    expect(v.is(CreateExpenseInputSchema, { ...expense, date: "2026-02-30" })).toBe(false);
    expect(v.is(CreateExpenseInputSchema, { ...expense, date: "1999-12-31" })).toBe(false);
    expect(v.is(CreateExpenseInputSchema, { ...expense, date: "2100-01-01" })).toBe(false);
  });
});

describe("UpdateExpenseInputSchema", () => {
  test("needs at least one field", () => {
    expect(v.is(UpdateExpenseInputSchema, {})).toBe(false);
    expect(v.is(UpdateExpenseInputSchema, { split: "income" })).toBe(true);
  });
});

describe("ImportInputSchema", () => {
  const row = {
    date: "2026-11-03",
    description: "Coop",
    amount: 1250,
    split: "income",
    fingerprint: FP,
  };

  test("accepts selected rows", () => {
    expect(
      v.is(ImportInputSchema, { paidBy: "u_a", rows: [row, { ...row, fingerprint: FP2 }] }),
    ).toBe(true);
  });

  test("refuses an empty selection, too many rows and duplicate fingerprints", () => {
    expect(v.is(ImportInputSchema, { paidBy: "u_a", rows: [] })).toBe(false);
    const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => row);
    expect(v.is(ImportInputSchema, { paidBy: "u_a", rows: many })).toBe(false);
    expect(v.is(ImportInputSchema, { paidBy: "u_a", rows: [row, row] })).toBe(false);
  });

  test("refuses malformed fingerprints", () => {
    expect(
      v.is(ImportInputSchema, { paidBy: "u_a", rows: [{ ...row, fingerprint: "A".repeat(64) }] }),
    ).toBe(false);
  });
});

describe("SalaryInputSchema", () => {
  test("zero is a valid salary; negatives are not", () => {
    expect(v.is(SalaryInputSchema, { amount: 0 })).toBe(true);
    expect(v.is(SalaryInputSchema, { amount: -1 })).toBe(false);
  });
});

describe("SettleInputSchema", () => {
  test("names the balance the person saw: even, or who owes whom how much", () => {
    const owes = { kind: "owes", from: "u_a", to: "u_b", amount: 100 };
    expect(v.is(SettleInputSchema, { expected: { kind: "even" } })).toBe(true);
    expect(v.is(SettleInputSchema, { expected: owes })).toBe(true);
    expect(v.is(SettleInputSchema, { expected: { ...owes, amount: 99_999_999_999 } })).toBe(true);
  });

  test("refuses a missing, zero, fractional or self-owed balance", () => {
    const owes = { kind: "owes", from: "u_a", to: "u_b", amount: 100 };
    expect(v.is(SettleInputSchema, {})).toBe(false);
    expect(v.is(SettleInputSchema, { expected: null })).toBe(false);
    expect(v.is(SettleInputSchema, { expected: { ...owes, amount: 0 } })).toBe(false);
    expect(v.is(SettleInputSchema, { expected: { ...owes, amount: 1.5 } })).toBe(false);
    expect(v.is(SettleInputSchema, { expected: { ...owes, to: "u_a" } })).toBe(false);
    expect(v.is(SettleInputSchema, { expected: { kind: "settled" } })).toBe(false);
  });
});

describe("SettleAllInputSchema", () => {
  test("carries the months the person saw as well as the balance", () => {
    const even = { kind: "even" };
    expect(v.is(SettleAllInputSchema, { expected: even, months: ["2026-10", "2026-11"] })).toBe(
      true,
    );
    expect(v.is(SettleAllInputSchema, { expected: even })).toBe(false);
    expect(v.is(SettleAllInputSchema, { expected: even, months: [] })).toBe(false);
    expect(v.is(SettleAllInputSchema, { expected: even, months: ["2026-13"] })).toBe(false);
    expect(v.is(SettleAllInputSchema, { expected: even, months: ["1999-12"] })).toBe(false);
  });
});

describe("InputMonthSchema", () => {
  test("accepts the same years as an expense date", () => {
    expect(v.is(InputMonthSchema, "2000-01")).toBe(true);
    expect(v.is(InputMonthSchema, "2099-12")).toBe(true);
    expect(v.is(InputMonthSchema, "1999-12")).toBe(false);
    expect(v.is(InputMonthSchema, "0050-03")).toBe(false);
    expect(v.is(InputMonthSchema, "2100-01")).toBe(false);
    expect(v.is(InputMonthSchema, "2026-13")).toBe(false);
  });
});
