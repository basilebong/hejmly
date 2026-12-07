import type { UserId } from "@hejmly/core/shared";
import { type Month, monthNamer, monthsSentence } from "../shared/index.ts";

const BODY_MAX = 400;
const TAG_HASH_LENGTH = 10;

const monthNames = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const monthYearNames = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const formatMonth = (month: Month, withYear: boolean): string =>
  (withYear ? monthYearNames : monthNames).format(new Date(`${month}-01T12:00:00Z`));

const capped = (body: string): string =>
  body.length <= BODY_MAX ? body : `${body.slice(0, BODY_MAX - 1)}…`;

export const describeAdded = (
  who: string,
  count: number,
  months: readonly Month[],
  currentMonth: Month,
): string => {
  const into = `${months.length > 2 ? "across" : "to"} ${monthsSentence(months, monthNamer(currentMonth, formatMonth))}`;
  return capped(`${who} added ${count === 1 ? "an expense" : `${count} expenses`} ${into}`);
};

export const describeSettled = (
  who: string,
  months: readonly Month[],
  currentMonth: Month,
  deletedOn: string,
): string =>
  capped(
    `${who} settled ${monthsSentence(months, monthNamer(currentMonth, formatMonth))}. Details are deleted on ${deletedOn} unless one of you undoes it.`,
  );

export const describeReopened = (who: string, month: Month, currentMonth: Month): string =>
  capped(`${who} undid the ${monthNamer(currentMonth, formatMonth)(month)} settlement`);

export const deletionDay = (at: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone }).format(
    new Date(at),
  );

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
