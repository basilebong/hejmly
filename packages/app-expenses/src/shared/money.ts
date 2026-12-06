import { err, ok, type Result } from "@hejmly/core/shared";
import * as v from "valibot";

export const MAX_AMOUNT = 9_999_999_999;

export const MinorSchema = v.pipe(
  v.number(),
  v.safeInteger(),
  v.minValue(0),
  v.maxValue(MAX_AMOUNT, "That amount is too large"),
);

export const PositiveMinorSchema = v.pipe(MinorSchema, v.minValue(1, "Enter an amount above zero"));

export const minorDigits = (currency: string): number =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;

export const formatMoney = (minor: number, currency: string, locale?: string): string => {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    minor / 10 ** digits,
  );
};

export type MoneyError = "empty" | "format" | "precision" | "too_large";

export type MoneyFormat = { decimal: "." | ","; digits: number };

const CURRENCY_EDGE = /^(?:[A-Za-z]{3}|[€$£¥])\s*|\s*(?:[A-Za-z]{3}|[€$£¥])$/g;
const GROUP_CHARS = ["'", "’", " ", " ", " "];

const isGroupedInteger = (raw: string, groupChars: readonly string[]): boolean => {
  if (/^\d*$/.test(raw)) return true;
  const groups = raw.split(new RegExp(`[${groupChars.map((c) => `\\${c}`).join("")}]`));
  const [head, ...tail] = groups;
  if (head === undefined || !/^\d{1,3}$/.test(head) || tail.length === 0) return false;
  return tail.every((g) => /^\d{3}$/.test(g));
};

type Signed = { negative: boolean; body: string };

const splitSign = (raw: string): Signed | null => {
  if (raw.startsWith("(") && raw.endsWith(")")) {
    const body = raw.slice(1, -1).trim();
    return /^[-+]|-$/.test(body) ? null : { negative: true, body };
  }
  const leading = raw.match(/^[-+]\s*/);
  const trailing = raw.endsWith("-");
  if (leading !== null && trailing) return null;
  if (leading !== null) {
    const body = raw.slice(leading[0].length);
    return /^[-+]/.test(body) ? null : { negative: leading[0].startsWith("-"), body };
  }
  if (trailing) {
    const body = raw.slice(0, -1).trim();
    return body.endsWith("-") ? null : { negative: true, body };
  }
  return { negative: false, body: raw };
};

export const parseMoneyInput = (raw: string, format: MoneyFormat): Result<number, MoneyError> => {
  const trimmed = raw.replaceAll("−", "-").trim();
  if (trimmed.length === 0) return err("empty");
  const stripped = trimmed.replace(CURRENCY_EDGE, "").trim();
  const signed = splitSign(stripped);
  if (signed === null) return err("format");

  const groupSep = format.decimal === "." ? "," : ".";
  const [intPart = "", fracPart, ...rest] = signed.body.split(format.decimal);
  if (rest.length > 0) return err("format");
  if (!isGroupedInteger(intPart, [...GROUP_CHARS, groupSep])) return err("format");
  if (fracPart !== undefined && !/^\d*$/.test(fracPart)) return err("format");

  const digitsOnly = intPart.replace(/\D/g, "");
  const fraction = fracPart ?? "";
  if (digitsOnly.length === 0 && fraction.length === 0) return err("format");
  if (fraction.length > format.digits) return err("precision");

  const minor =
    BigInt(digitsOnly.length === 0 ? "0" : digitsOnly) * 10n ** BigInt(format.digits) +
    BigInt(fraction.padEnd(format.digits, "0") || "0");
  if (minor > BigInt(MAX_AMOUNT)) return err("too_large");
  const value = Number(minor);
  return ok(signed.negative && value !== 0 ? -value : value);
};
