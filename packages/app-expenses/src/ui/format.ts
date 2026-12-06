import { formatMoney, type Month, minorDigits } from "../shared/index.ts";

export const money = (minor: number, currency: string): string => formatMoney(minor, currency);

export const plainAmount = (minor: number, currency: string): string => {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(minor / 10 ** digits);
};

const utcDate = (iso: string): Date => new Date(`${iso}T12:00:00Z`);

export const shortDay = (day: string): string =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    utcDate(day),
  );

export const longDay = (day: string): string =>
  new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate(day));

export const shortDate = (at: number, withYear = false): string =>
  new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(new Date(at));

export const monthName = (month: Month, withYear = true): string =>
  new Intl.DateTimeFormat(undefined, {
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(utcDate(`${month}-01`));

export const moneyParts = (minor: number, currency: string): { unit: string; value: string } => {
  const parts = new Intl.NumberFormat(undefined, { style: "currency", currency }).formatToParts(
    minor / 10 ** minorDigits(currency),
  );
  const unit = parts.find((p) => p.type === "currency")?.value ?? currency;
  const value = parts
    .filter((p) => p.type !== "currency" && p.type !== "literal")
    .map((p) => p.value)
    .join("");
  return { unit, value };
};
