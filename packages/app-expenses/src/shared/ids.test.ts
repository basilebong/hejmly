import { describe, expect, test } from "bun:test";
import { isPendingExpenseId, parseExpenseId, pendingExpenseId } from "./ids.ts";

describe("pending expense ids", () => {
  test("a local id for an optimistic row is recognisable and never a server ULID", () => {
    const id = pendingExpenseId("k1");
    expect(isPendingExpenseId(id)).toBe(true);
    expect(isPendingExpenseId(parseExpenseId("01JABCDEFGHJKMNPQRSTVWXYZ0"))).toBe(false);
  });
});
