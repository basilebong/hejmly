import type { UserId } from "@hejmly/core/shared";
import { type Month, monthsSentence } from "../shared/index.ts";

const BODY_MAX = 400;
const TAG_HASH_LENGTH = 10;

const monthNames = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const monthName = (month: Month): string => monthNames.format(new Date(`${month}-01T12:00:00Z`));

const capped = (body: string): string =>
  body.length <= BODY_MAX ? body : `${body.slice(0, BODY_MAX - 1)}…`;

const intoMonths = (months: readonly Month[]): string =>
  `${months.length > 2 ? "across" : "to"} ${monthsSentence(months, monthName)}`;

export const describeAdded = (who: string, count: number, months: readonly Month[]): string =>
  capped(`${who} added ${count === 1 ? "an expense" : `${count} expenses`} ${intoMonths(months)}`);

export const describeSettled = (who: string, months: readonly Month[]): string =>
  capped(`${who} settled ${monthsSentence(months, monthName)}`);

export const describeReopened = (who: string, month: Month): string =>
  capped(`${who} reopened ${monthName(month)}`);

export const monthsUrl = (months: readonly Month[]): string => {
  const [only] = months;
  return months.length === 1 && only !== undefined ? `/expenses/${only}` : "/expenses";
};

export const settlementTag = (months: readonly Month[]): string => {
  const first = months[0];
  const last = months[months.length - 1];
  if (first === undefined || last === undefined) return "expenses-settle";
  return first === last ? `expenses-settle-${first}` : `expenses-settle-${first}-${last}`;
};

export type Window = { index: number; start: number; end: number };

export const windowOf = (at: number, size: number): Window => {
  const index = Math.floor(at / size);
  return { index, start: index * size, end: (index + 1) * size };
};

export const additionTag = async (
  by: UserId,
  windowIndex: number,
  sequence = 0,
): Promise<string> => {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(by)),
  );
  const hash = btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .slice(0, TAG_HASH_LENGTH);
  const base = `expenses-${hash}-${windowIndex.toString(36)}`;
  return sequence === 0 ? base : `${base}-${sequence.toString(36)}`;
};
