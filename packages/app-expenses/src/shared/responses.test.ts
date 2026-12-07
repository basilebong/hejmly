import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import * as v from "valibot";
import { parseMonth } from "./calendar.ts";
import { ExpensesErrorSchema } from "./responses.ts";

describe("ExpensesErrorSchema", () => {
  test("reads the structured errors the server sends", () => {
    const locked = {
      kind: "month_locked",
      months: [{ month: "2026-11", status: "settled" }],
    };
    expect(v.parse(ExpensesErrorSchema, locked)).toEqual({
      kind: "month_locked",
      months: [{ month: parseMonth("2026-11"), status: "settled" }],
    });
    const stale = {
      kind: "settlement_stale",
      expected: { kind: "even" },
      actual: { kind: "owes", from: "u_a", to: "u_b", amount: 5 },
    };
    expect(v.parse(ExpensesErrorSchema, stale)).toEqual({
      kind: "settlement_stale",
      expected: { kind: "even" },
      actual: { kind: "owes", from: parseUserId("u_a"), to: parseUserId("u_b"), amount: 5 },
    });
    expect(
      v.parse(ExpensesErrorSchema, {
        kind: "month_not_settleable",
        month: "2026-11",
        reason: "waiting",
      }),
    ).toEqual({ kind: "month_not_settleable", month: parseMonth("2026-11"), reason: "waiting" });
  });

  test("anything else is not an expenses error", () => {
    expect(v.is(ExpensesErrorSchema, { kind: "too_large" })).toBe(false);
    expect(v.is(ExpensesErrorSchema, { kind: "month_locked", months: [{ month: "x" }] })).toBe(
      false,
    );
  });
});
