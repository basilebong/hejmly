import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import { parseDay } from "./calendar.ts";
import {
  amountForInput,
  decimalSeparatorFor,
  type ExpenseDraft,
  parseExpenseDraft,
  parseSalaryDraft,
} from "./drafts.ts";

const A = parseUserId("u_a");
const FORMAT = { decimal: ".", digits: 2 } as const;

const draft = (over: Partial<ExpenseDraft> = {}): ExpenseDraft => ({
  date: "2026-11-03",
  description: "Sofa",
  amount: "1299.50",
  paidBy: A,
  split: "equal",
  ...over,
});

describe("parseExpenseDraft", () => {
  test("a valid draft becomes a create input", () => {
    expect(parseExpenseDraft(draft(), FORMAT)).toEqual({
      kind: "ok",
      value: {
        date: parseDay("2026-11-03"),
        description: "Sofa",
        amount: 129950,
        paidBy: A,
        split: "equal",
      },
    });
  });

  test("reports every field problem at once, in words", () => {
    const r = parseExpenseDraft(
      draft({ date: "", description: "  ", amount: "12.505", paidBy: null }),
      FORMAT,
    );
    expect(r).toEqual({
      kind: "err",
      error: {
        date: "Pick a date",
        description: "Add a description",
        amount: "Use at most 2 decimals",
        paidBy: "Choose who paid",
      },
    });
  });

  test("amount messages", () => {
    const amountError = (amount: string) => {
      const r = parseExpenseDraft(draft({ amount }), FORMAT);
      return r.kind === "err" ? r.error.amount : null;
    };
    expect(amountError("")).toBe("Enter an amount");
    expect(amountError("abc")).toBe("Enter an amount like 12.50");
    expect(amountError("0")).toBe("Enter an amount above zero");
    expect(amountError("-3")).toBe("Enter an amount above zero");
    expect(amountError("999999999999")).toBe("That amount is too large");
  });

  test("uses the locale's decimal separator", () => {
    const r = parseExpenseDraft(draft({ amount: "12,50" }), { decimal: ",", digits: 2 });
    expect(r.kind === "ok" && r.value.amount).toBe(1250);
  });
});

describe("parseSalaryDraft", () => {
  test("zero is allowed, negatives and blanks are not", () => {
    expect(parseSalaryDraft("6'000", FORMAT)).toEqual({ kind: "ok", value: 600000 });
    expect(parseSalaryDraft("0", FORMAT)).toEqual({ kind: "ok", value: 0 });
    expect(parseSalaryDraft("-1", FORMAT)).toEqual({ kind: "err", error: "Enter 0 or more" });
    expect(parseSalaryDraft("", FORMAT)).toEqual({ kind: "err", error: "Enter your salary" });
  });
});

describe("amountForInput", () => {
  test("renders minor units back into an editable string, without grouping", () => {
    expect(amountForInput(129950, FORMAT)).toBe("1299.50");
    expect(amountForInput(5, { decimal: ",", digits: 2 })).toBe("0,05");
    expect(amountForInput(1200, { decimal: ".", digits: 0 })).toBe("1200");
  });
});

describe("decimalSeparatorFor", () => {
  test("reads it from the locale", () => {
    expect(decimalSeparatorFor("en-US")).toBe(".");
    expect(decimalSeparatorFor("de-DE")).toBe(",");
  });
});
