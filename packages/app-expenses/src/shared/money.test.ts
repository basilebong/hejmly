import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { formatMoney, MAX_AMOUNT, MinorSchema, minorDigits, parseMoneyInput } from "./money.ts";

describe("MinorSchema", () => {
  test("accepts non-negative safe integers up to the cap", () => {
    expect(v.is(MinorSchema, 0)).toBe(true);
    expect(v.is(MinorSchema, MAX_AMOUNT)).toBe(true);
  });

  test("rejects fractions, negatives, NaN and anything above the cap", () => {
    expect(v.is(MinorSchema, 1.5)).toBe(false);
    expect(v.is(MinorSchema, -1)).toBe(false);
    expect(v.is(MinorSchema, Number.NaN)).toBe(false);
    expect(v.is(MinorSchema, MAX_AMOUNT + 1)).toBe(false);
    expect(v.is(MinorSchema, "100")).toBe(false);
  });
});

describe("minorDigits", () => {
  test("reads the currency's minor unit from Intl", () => {
    expect(minorDigits("CHF")).toBe(2);
    expect(minorDigits("EUR")).toBe(2);
    expect(minorDigits("JPY")).toBe(0);
  });
});

describe("parseMoneyInput", () => {
  const parse = (raw: string, decimal: "." | "," = ".") =>
    parseMoneyInput(raw, { decimal, digits: 2 });

  test("plain and decimal amounts become minor units", () => {
    expect(parse("12")).toEqual({ kind: "ok", value: 1200 });
    expect(parse("12.5")).toEqual({ kind: "ok", value: 1250 });
    expect(parse("12.05")).toEqual({ kind: "ok", value: 1205 });
    expect(parse(".5")).toEqual({ kind: "ok", value: 50 });
  });

  test("thousands separators are ignored, whatever the bank uses", () => {
    expect(parse("1'234.50")).toEqual({ kind: "ok", value: 123450 });
    expect(parse("1’234.50")).toEqual({ kind: "ok", value: 123450 });
    expect(parse("1,234.50")).toEqual({ kind: "ok", value: 123450 });
    expect(parse("1 234.50")).toEqual({ kind: "ok", value: 123450 });
    expect(parse("1 234.50")).toEqual({ kind: "ok", value: 123450 });
    expect(parse("1.234,50", ",")).toEqual({ kind: "ok", value: 123450 });
    expect(parse("12,5", ",")).toEqual({ kind: "ok", value: 1250 });
  });

  test("signs: leading minus, trailing minus, parentheses and leading plus", () => {
    expect(parse("-12.50")).toEqual({ kind: "ok", value: -1250 });
    expect(parse("12.50-")).toEqual({ kind: "ok", value: -1250 });
    expect(parse("(12.50)")).toEqual({ kind: "ok", value: -1250 });
    expect(parse("+12.50")).toEqual({ kind: "ok", value: 1250 });
    expect(parse("−12.50")).toEqual({ kind: "ok", value: -1250 });
  });

  test("currency codes and symbols around the number are tolerated", () => {
    expect(parse("CHF 12.50")).toEqual({ kind: "ok", value: 1250 });
    expect(parse("-12,50 €", ",")).toEqual({ kind: "ok", value: -1250 });
    expect(parse("$12.50")).toEqual({ kind: "ok", value: 1250 });
  });

  test("never rounds silently: too many decimals is an error", () => {
    expect(parse("12.505")).toEqual({ kind: "err", error: "precision" });
  });

  test("garbage, empty and double signs are errors", () => {
    expect(parse("")).toEqual({ kind: "err", error: "empty" });
    expect(parse("   ")).toEqual({ kind: "err", error: "empty" });
    expect(parse("abc")).toEqual({ kind: "err", error: "format" });
    expect(parse("1.2.3")).toEqual({ kind: "err", error: "format" });
    expect(parse("--12")).toEqual({ kind: "err", error: "format" });
    expect(parse("-12-")).toEqual({ kind: "err", error: "format" });
    expect(parse("12.50", ",")).toEqual({ kind: "err", error: "format" });
    expect(parse("1e5")).toEqual({ kind: "err", error: "format" });
    expect(parse("0x10")).toEqual({ kind: "err", error: "format" });
  });

  test("amounts above the cap are refused", () => {
    expect(parse("100000000.00")).toEqual({ kind: "err", error: "too_large" });
    expect(parse("99999999999999999999")).toEqual({ kind: "err", error: "too_large" });
  });

  test("zero-digit currencies reject decimals", () => {
    expect(parseMoneyInput("1200", { decimal: ".", digits: 0 })).toEqual({
      kind: "ok",
      value: 1200,
    });
    expect(parseMoneyInput("12.5", { decimal: ".", digits: 0 })).toEqual({
      kind: "err",
      error: "precision",
    });
  });
});

describe("formatMoney", () => {
  test("formats minor units in the household currency", () => {
    expect(formatMoney(123450, "CHF", "en-US")).toBe("CHF\u00a01,234.50");
    expect(formatMoney(5, "EUR", "en-IE")).toBe("€0.05");
  });
});
