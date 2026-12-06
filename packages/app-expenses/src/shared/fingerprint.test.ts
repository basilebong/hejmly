import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { parseDay } from "./calendar.ts";
import { FingerprintSchema, fingerprintDebits } from "./fingerprint.ts";
import type { StatementRow } from "./statement.ts";

const debit = (over: Partial<Extract<StatementRow, { kind: "debit" }>> = {}): StatementRow => ({
  kind: "debit",
  line: 2,
  date: parseDay("2026-11-01"),
  description: "Coop",
  amount: 1250,
  ...over,
});

describe("fingerprintDebits", () => {
  test("produces a sha-256 hex fingerprint per debit row only", async () => {
    const out = await fingerprintDebits([
      debit(),
      { kind: "credit", line: 3, date: parseDay("2026-11-01"), description: "x", amount: 1 },
      { kind: "invalid", line: 4, problem: "date" },
    ]);
    expect(out).toHaveLength(1);
    expect(v.is(FingerprintSchema, out[0]?.fingerprint)).toBe(true);
    expect(out[0]?.row.line).toBe(2);
  });

  test("the same bank line in a later export gets the same fingerprint", async () => {
    const [first] = await fingerprintDebits([debit({ line: 2 })]);
    const [again] = await fingerprintDebits([debit({ line: 40, description: "  COOP " })]);
    expect(first?.fingerprint).toBe(again?.fingerprint);
  });

  test("two identical purchases on the same day stay distinct", async () => {
    const out = await fingerprintDebits([debit({ line: 2 }), debit({ line: 3 })]);
    expect(out[0]?.fingerprint).not.toBe(out[1]?.fingerprint);
  });

  test("a different date, amount or description changes it", async () => {
    const [base] = await fingerprintDebits([debit()]);
    const variants = await fingerprintDebits([
      debit({ date: parseDay("2026-11-02") }),
      debit({ amount: 1251 }),
      debit({ description: "Migros" }),
    ]);
    for (const other of variants) expect(other.fingerprint).not.toBe(base?.fingerprint);
  });
});
