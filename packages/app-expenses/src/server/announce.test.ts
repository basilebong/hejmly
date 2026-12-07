import { describe, expect, test } from "bun:test";
import { parseUserId } from "@hejmly/core/shared";
import { parseMonth } from "../shared/index.ts";
import {
  additionTag,
  deletionDay,
  describeAdded,
  describeReopened,
  describeSettled,
  monthsUrl,
  settlementTag,
  windowOf,
} from "./announce.ts";

const SEP = parseMonth("2026-09");
const OCT = parseMonth("2026-10");
const NOV = parseMonth("2026-11");
const DEC = parseMonth("2026-12");
const DEC_2025 = parseMonth("2025-12");

describe("describeAdded", () => {
  test("names the person, how many and the month, never what or how much", () => {
    expect(describeAdded("Basile", 1, [NOV], DEC)).toBe("Basile added an expense to November");
    expect(describeAdded("Basile", 3, [NOV], DEC)).toBe("Basile added 3 expenses to November");
    expect(describeAdded("Anna", 5, [OCT, NOV], DEC)).toBe(
      "Anna added 5 expenses to October and November",
    );
    expect(describeAdded("Anna", 40, [SEP, OCT, NOV], DEC)).toBe(
      "Anna added 40 expenses across 3 months",
    );
  });

  test("names the year of a month outside the current year", () => {
    expect(describeAdded("Anna", 2, [DEC_2025, DEC], DEC)).toBe(
      "Anna added 2 expenses to December 2025 and December",
    );
  });

  test("keeps a very long name from blowing up the notification", () => {
    const body = describeAdded("x".repeat(500), 2, [NOV], DEC);
    expect(body.length).toBeLessThanOrEqual(400);
    expect(body.endsWith("…")).toBe(true);
  });
});

describe("describeSettled", () => {
  const tail = "Details are deleted on 17 Dec unless one of you undoes it.";

  test("names the person, the months and when their details are deleted", () => {
    expect(describeSettled("Basile", [NOV], DEC, "17 Dec")).toBe(
      `Basile settled November. ${tail}`,
    );
    expect(describeSettled("Basile", [NOV, OCT], DEC, "17 Dec")).toBe(
      `Basile settled October and November. ${tail}`,
    );
    expect(describeSettled("Basile", [SEP, OCT, NOV], DEC, "17 Dec")).toBe(
      `Basile settled 3 months. ${tail}`,
    );
  });

  test("names the year of a month outside the current year", () => {
    expect(describeSettled("Basile", [DEC_2025], DEC, "17 Dec")).toBe(
      `Basile settled December 2025. ${tail}`,
    );
  });
});

describe("describeReopened", () => {
  test("names the person and the month, with the year when it isn't this year's", () => {
    expect(describeReopened("Basile", NOV, DEC)).toBe("Basile undid the November settlement");
    expect(describeReopened("Basile", DEC_2025, DEC)).toBe(
      "Basile undid the December 2025 settlement",
    );
  });
});

describe("deletionDay", () => {
  test("is the household's calendar day", () => {
    const lateEvening = new Date("2026-12-16T23:30:00Z").getTime();
    expect(deletionDay(lateEvening, "Europe/Zurich")).toBe("17 Dec");
    expect(deletionDay(lateEvening, "UTC")).toBe("16 Dec");
  });
});

describe("monthsUrl", () => {
  test("opens the month when there is one, the expenses home otherwise", () => {
    expect(monthsUrl([NOV])).toBe("/expenses/2026-11");
    expect(monthsUrl([OCT, NOV])).toBe("/expenses");
    expect(monthsUrl([])).toBe("/expenses");
  });
});

describe("settlementTag", () => {
  test("is a valid push Topic shared by every message about the same month", () => {
    expect(settlementTag([NOV])).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(settlementTag([NOV])).toBe(settlementTag([NOV]));
    expect(settlementTag([OCT])).not.toBe(settlementTag([NOV]));
  });

  test("a message about several months fits and differs from each single month", () => {
    const many = settlementTag([parseMonth("2000-01"), parseMonth("2099-12")]);
    expect(many).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(settlementTag([OCT, NOV])).not.toBe(settlementTag([NOV]));
    expect(settlementTag([OCT, NOV])).not.toBe(settlementTag([OCT]));
  });
});

describe("windowOf", () => {
  test("puts every moment in exactly one window", () => {
    expect(windowOf(0, 60_000)).toEqual({ index: 0, start: 0, end: 60_000 });
    expect(windowOf(59_999, 60_000)).toEqual({ index: 0, start: 0, end: 60_000 });
    expect(windowOf(60_000, 60_000)).toEqual({ index: 1, start: 60_000, end: 120_000 });
  });
});

describe("additionTag", () => {
  const anna = parseUserId("u_anna");
  const basile = parseUserId("u_basile");

  test("is a valid push Topic, stable for one person and window", async () => {
    const tag = await additionTag(anna, 29_000_000);
    expect(tag).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(await additionTag(anna, 29_000_000)).toBe(tag);
  });

  test("differs between people and windows, and from the settlement tags", async () => {
    const tags = new Set([
      await additionTag(anna, 29_000_000),
      await additionTag(basile, 29_000_000),
      await additionTag(anna, 29_000_001),
      settlementTag([NOV]),
    ]);
    expect(tags.size).toBe(4);
  });

  test("fits a long user id and a short test window's large index", async () => {
    const long = parseUserId("x".repeat(64));
    expect(await additionTag(long, 9_999_999_999, 99)).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
  });

  test("a follow-up announcement for the same window does not replace the first", async () => {
    const first = await additionTag(anna, 29_000_000);
    expect(await additionTag(anna, 29_000_000, 1)).not.toBe(first);
    expect(await additionTag(anna, 29_000_000, 0)).toBe(first);
  });
});
