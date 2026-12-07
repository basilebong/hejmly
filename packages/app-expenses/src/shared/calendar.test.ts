import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import {
  DaySchema,
  dayInZone,
  localDay,
  MonthSchema,
  monthOf,
  parseDay,
  parseMonth,
  previousMonth,
  tryParseDay,
} from "./calendar.ts";

describe("DaySchema", () => {
  test("accepts a real calendar day", () => {
    expect(v.is(DaySchema, "2026-02-28")).toBe(true);
    expect(v.is(DaySchema, "2028-02-29")).toBe(true);
  });

  test("rejects days that do not exist and non-ISO shapes", () => {
    expect(v.is(DaySchema, "2026-02-29")).toBe(false);
    expect(v.is(DaySchema, "2026-13-01")).toBe(false);
    expect(v.is(DaySchema, "31.12.2026")).toBe(false);
    expect(v.is(DaySchema, "2026-1-01")).toBe(false);
  });
});

describe("MonthSchema", () => {
  test("accepts YYYY-MM", () => {
    expect(v.is(MonthSchema, "2026-11")).toBe(true);
  });

  test("rejects other shapes and out-of-range months", () => {
    expect(v.is(MonthSchema, "2026-00")).toBe(false);
    expect(v.is(MonthSchema, "2026-13")).toBe(false);
    expect(v.is(MonthSchema, "2026-1")).toBe(false);
    expect(v.is(MonthSchema, "2026-11-01")).toBe(false);
  });
});

describe("month helpers", () => {
  test("monthOf takes the month of a day", () => {
    expect(monthOf(parseDay("2026-11-30"))).toBe(parseMonth("2026-11"));
  });

  test("previousMonth wraps the year", () => {
    expect(previousMonth(parseMonth("2026-01"))).toBe(parseMonth("2025-12"));
    expect(previousMonth(parseMonth("2026-11"))).toBe(parseMonth("2026-10"));
  });

  test("localDay uses the local calendar", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe(parseDay("2026-01-05"));
  });
});

describe("dayInZone", () => {
  test("names the calendar day of an instant in the household's time zone", () => {
    const at = new Date("2026-11-30T12:00:00Z");
    expect(dayInZone(at, "UTC")).toBe(parseDay("2026-11-30"));
    expect(dayInZone(at, "Europe/Zurich")).toBe(parseDay("2026-11-30"));
    expect(dayInZone(at, "Pacific/Auckland")).toBe(parseDay("2026-12-01"));
  });

  test("a zone behind UTC can still be on the previous day and month", () => {
    const at = new Date("2027-01-01T03:00:00Z");
    expect(dayInZone(at, "America/Los_Angeles")).toBe(parseDay("2026-12-31"));
    expect(dayInZone(at, "Europe/Zurich")).toBe(parseDay("2027-01-01"));
  });
});

describe("tryParseDay", () => {
  test("a real calendar day or null, never a throw", () => {
    expect(tryParseDay("2026-11-03")).toBe(parseDay("2026-11-03"));
    expect(tryParseDay("2026-02-30")).toBeNull();
    expect(tryParseDay("")).toBeNull();
  });
});
