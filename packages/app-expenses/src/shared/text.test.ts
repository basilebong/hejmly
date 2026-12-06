import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { cleanText, DESCRIPTION_MAX, truncate } from "./text.ts";
import { DescriptionSchema } from "./validation.ts";

describe("cleanText", () => {
  test("trims and collapses whitespace, including newlines and tabs", () => {
    expect(cleanText("  Coop   Pronto\n\tZürich  ")).toBe("Coop Pronto Zürich");
  });

  test("drops control characters", () => {
    expect(cleanText("a\u0000b\u0007c\u009bd")).toBe("abcd");
  });

  test("drops bidi overrides and zero-width characters that can disguise text", () => {
    expect(cleanText("abc‮gnp.exe")).toBe("abcgnp.exe");
    expect(cleanText("a⁦b⁩c")).toBe("abc");
    expect(cleanText("pay​pal﻿")).toBe("paypal");
  });

  test("keeps ordinary accents, emoji and punctuation", () => {
    expect(cleanText("Café « Été » – 🍕 #12")).toBe("Café « Été » – 🍕 #12");
  });

  test("normalizes to NFC so look-alike sequences compare equal", () => {
    expect(cleanText("Café")).toBe("Café");
  });
});

describe("truncate", () => {
  test("counts UTF-16 units like the server's length check, and never splits an emoji", () => {
    const text = `${"🛒".repeat(5)}${"x".repeat(300)}`;
    const cut = truncate(text, DESCRIPTION_MAX);
    expect(cut.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(cut.startsWith("🛒".repeat(5))).toBe(true);
    expect(v.is(DescriptionSchema, cut)).toBe(true);
    expect(truncate("a🛒", 2)).toBe("a");
    expect(truncate("short", 200)).toBe("short");
  });
});
