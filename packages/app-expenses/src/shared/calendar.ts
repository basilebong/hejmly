import * as v from "valibot";

type Ymd = { y: number; m: number; d: number };

const splitYmd = (raw: string): Ymd => {
  const [y = "", m = "", d = ""] = raw.split("-");
  return { y: Number(y), m: Number(m), d: Number(d) };
};

export const isCalendarDay = (raw: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const { y, m, d } = splitYmd(raw);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};

export const DaySchema = v.pipe(
  v.string(),
  v.check(isCalendarDay, "Use a date like 2026-10-31"),
  v.brand("Day"),
);
export type Day = v.InferOutput<typeof DaySchema>;
export const parseDay = (raw: unknown): Day => v.parse(DaySchema, raw);
export const tryParseDay = (raw: unknown): Day | null => {
  const parsed = v.safeParse(DaySchema, raw);
  return parsed.success ? parsed.output : null;
};

export const MonthSchema = v.pipe(
  v.string(),
  v.regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-10"),
  v.brand("Month"),
);
export type Month = v.InferOutput<typeof MonthSchema>;
export const parseMonth = (raw: unknown): Month => v.parse(MonthSchema, raw);

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

export const dayFromParts = (y: number, m: number, d: number): Day | null => {
  const raw = `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
  return isCalendarDay(raw) ? parseDay(raw) : null;
};

export const monthOf = (day: Day): Month => parseMonth(day.slice(0, 7));

export const previousMonth = (month: Month): Month => {
  const { y, m } = splitYmd(month);
  return m === 1 ? parseMonth(`${pad(y - 1, 4)}-12`) : parseMonth(`${pad(y, 4)}-${pad(m - 1, 2)}`);
};

export const localDay = (at: Date): Day =>
  parseDay(`${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1, 2)}-${pad(at.getDate(), 2)}`);

export const dayInZone = (at: Date, timeZone: string): Day => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return parseDay(`${part("year")}-${part("month")}-${part("day")}`);
};
