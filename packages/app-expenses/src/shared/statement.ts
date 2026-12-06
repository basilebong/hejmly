import * as v from "valibot";
import { type Day, dayFromParts } from "./calendar.ts";
import {
  type CsvRecord,
  dataRecords,
  detectHeaderRow,
  headerCells,
  MAX_CSV_COLUMNS,
  MAX_CSV_ROWS,
} from "./csv.ts";
import { parseMoneyInput } from "./money.ts";
import { cleanText, DESCRIPTION_MAX, truncate } from "./text.ts";
import { InputDaySchema } from "./validation.ts";

export const DATE_FORMATS = [
  "YYYY-MM-DD",
  "YYYY/MM/DD",
  "DD.MM.YYYY",
  "DD.MM.YY",
  "DD/MM/YYYY",
  "MM/DD/YYYY",
  "DD-MM-YYYY",
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

type DatePattern = { regex: RegExp; order: "ymd" | "dmy" | "mdy"; shortYear: boolean };

const DATE_PATTERNS: Record<DateFormat, DatePattern> = {
  "YYYY-MM-DD": { regex: /^(\d{4})-(\d{1,2})-(\d{1,2})$/, order: "ymd", shortYear: false },
  "YYYY/MM/DD": { regex: /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/, order: "ymd", shortYear: false },
  "DD.MM.YYYY": { regex: /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, order: "dmy", shortYear: false },
  "DD.MM.YY": { regex: /^(\d{1,2})\.(\d{1,2})\.(\d{2})$/, order: "dmy", shortYear: true },
  "DD/MM/YYYY": { regex: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: "dmy", shortYear: false },
  "MM/DD/YYYY": { regex: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: "mdy", shortYear: false },
  "DD-MM-YYYY": { regex: /^(\d{1,2})-(\d{1,2})-(\d{4})$/, order: "dmy", shortYear: false },
};

export const parseBankDate = (raw: string, format: DateFormat): Day | null => {
  const token = raw.trim().split(/[\sT]/)[0] ?? "";
  const pattern = DATE_PATTERNS[format];
  const m = pattern.regex.exec(token);
  if (m === null) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const year = (y: number): number => (pattern.shortYear ? 2000 + y : y);
  if (pattern.order === "ymd") return dayFromParts(a, b, c);
  if (pattern.order === "dmy") return dayFromParts(year(c), b, a);
  return dayFromParts(year(c), a, b);
};

const nonBlank = (values: readonly string[]): string[] => values.filter((s) => s.trim() !== "");

export const detectDateFormats = (values: readonly string[]): DateFormat[] => {
  const present = nonBlank(values);
  if (present.length === 0) return [];
  return DATE_FORMATS.filter((f) => present.every((s) => parseBankDate(s, f) !== null));
};

export const detectDecimal = (values: readonly string[]): "." | "," => {
  const tails = nonBlank(values).map((s) => s.trim().replace(/\D+$/, ""));
  const comma = tails.some((s) => /,\d{1,2}$/.test(s));
  const dot = tails.some((s) => /\.\d{1,2}$/.test(s));
  return comma && !dot ? "," : ".";
};

const ColumnSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(MAX_CSV_COLUMNS - 1),
);

export const AmountColumnsSchema = v.variant("kind", [
  v.object({
    kind: v.literal("signed"),
    column: ColumnSchema,
    outgoing: v.picklist(["negative", "positive"]),
  }),
  v.object({ kind: v.literal("split"), debit: ColumnSchema, credit: ColumnSchema }),
]);
export type AmountColumns = v.InferOutput<typeof AmountColumnsSchema>;

export const ColumnMappingSchema = v.object({
  headerRow: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_CSV_ROWS))),
  date: ColumnSchema,
  dateFormat: v.picklist(DATE_FORMATS),
  description: v.pipe(v.array(ColumnSchema), v.minLength(1), v.maxLength(3)),
  amount: AmountColumnsSchema,
  decimal: v.picklist([".", ","]),
});
export type ColumnMapping = v.InferOutput<typeof ColumnMappingSchema>;

export type RowProblem = "columns" | "date" | "amount" | "zero_amount" | "description";

export type StatementRow =
  | { kind: "debit"; line: number; date: Day; description: string; amount: number }
  | { kind: "credit"; line: number; date: Day; description: string; amount: number }
  | { kind: "invalid"; line: number; problem: RowProblem };

export type DebitRow = Extract<StatementRow, { kind: "debit" }>;

type Flow = { kind: "debit" | "credit"; amount: number } | { kind: "zero" } | { kind: "bad" };

const readAmount = (raw: string, decimal: "." | ",", digits: number): number | null | "empty" => {
  const parsed = parseMoneyInput(raw, { decimal, digits });
  if (parsed.kind === "ok") return parsed.value;
  return parsed.error === "empty" ? "empty" : null;
};

const flowOf = (cells: readonly string[], mapping: ColumnMapping, digits: number): Flow => {
  const amount = mapping.amount;
  if (amount.kind === "signed") {
    const value = readAmount(cells[amount.column] ?? "", mapping.decimal, digits);
    if (value === null || value === "empty") return { kind: "bad" };
    if (value === 0) return { kind: "zero" };
    const outgoing = amount.outgoing === "negative" ? value < 0 : value > 0;
    return { kind: outgoing ? "debit" : "credit", amount: Math.abs(value) };
  }
  const debit = readAmount(cells[amount.debit] ?? "", mapping.decimal, digits);
  const credit = readAmount(cells[amount.credit] ?? "", mapping.decimal, digits);
  if (debit === null || credit === null) return { kind: "bad" };
  const out = debit === "empty" ? 0 : Math.abs(debit);
  const into = credit === "empty" ? 0 : Math.abs(credit);
  if (out > 0 && into > 0) return { kind: "bad" };
  if (out > 0) return { kind: "debit", amount: out };
  if (into > 0) return { kind: "credit", amount: into };
  return { kind: "zero" };
};

const usedColumns = (mapping: ColumnMapping): number[] => [
  mapping.date,
  ...mapping.description,
  ...(mapping.amount.kind === "signed"
    ? [mapping.amount.column]
    : [mapping.amount.debit, mapping.amount.credit]),
];

const describe = (cells: readonly string[], columns: readonly number[]): string =>
  truncate(
    columns
      .map((i) => cleanText(cells[i] ?? ""))
      .filter((s) => s.length > 0)
      .join(" · "),
    DESCRIPTION_MAX,
  );

export const applyMapping = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  digits: number,
): StatementRow[] => {
  const widest = Math.max(...usedColumns(mapping));
  return dataRecords(records, mapping.headerRow).map((record): StatementRow => {
    const { line, cells } = record;
    if (cells.length <= widest) return { kind: "invalid", line, problem: "columns" };
    const date = parseBankDate(cells[mapping.date] ?? "", mapping.dateFormat);
    if (date === null || !v.is(InputDaySchema, date)) {
      return { kind: "invalid", line, problem: "date" };
    }
    const flow = flowOf(cells, mapping, digits);
    if (flow.kind === "bad") return { kind: "invalid", line, problem: "amount" };
    if (flow.kind === "zero") return { kind: "invalid", line, problem: "zero_amount" };
    const description = describe(cells, mapping.description);
    if (description.length === 0) return { kind: "invalid", line, problem: "description" };
    return { kind: flow.kind, line, date, description, amount: flow.amount };
  });
};

const DEBIT_HEADER =
  /debit|belastung|soll|lastschrift|ausgang|withdrawal|paid out|money out|débit|addebito|uitgave/i;
const CREDIT_HEADER =
  /credit|gutschrift|haben|eingang|deposit|paid in|money in|crédit|accredito|inkomst/i;
const AMOUNT_HEADER = /amount|betrag|montant|importo|bedrag|umsatz/i;
const BALANCE_HEADER = /balance|saldo|solde/i;
const TEXT_HEADER =
  /text|descr|beschreib|libell|detail|payee|merchant|empfänger|verwendungszweck|memo|omschrijving|name/i;

const columnValues = (records: readonly CsvRecord[], column: number): string[] =>
  records.map((r) => r.cells[column] ?? "");

const MOSTLY = 0.8;

const mostly = (values: readonly string[], test: (s: string) => boolean): boolean => {
  const present = nonBlank(values);
  return present.length > 0 && present.filter(test).length / present.length >= MOSTLY;
};

export const isMoneyColumn = (values: readonly string[], decimal: "." | ","): boolean =>
  mostly(values, (s) => parseMoneyInput(s, { decimal, digits: 2 }).kind === "ok");

const likelyDateFormats = (values: readonly string[]): DateFormat[] =>
  DATE_FORMATS.filter((f) => mostly(values, (s) => parseBankDate(s, f) !== null));

export const suggestMapping = (records: readonly CsvRecord[]): ColumnMapping | null => {
  const headerRow = detectHeaderRow(records);
  const header = headerCells(records, headerRow).map((c) => cleanText(c));
  const data = dataRecords(records, headerRow);
  const width = data.reduce((w, r) => Math.max(w, r.cells.length), header.length);
  const indexes = Array.from({ length: Math.min(width, MAX_CSV_COLUMNS) }, (_, i) => i);

  const dated = indexes
    .map((i) => ({ i, formats: likelyDateFormats(columnValues(data, i)) }))
    .find(({ formats }) => formats.length > 0);
  const dateFormat = dated?.formats[0];
  if (dated === undefined || dateFormat === undefined) return null;

  const decimal = detectDecimal(
    indexes
      .filter((i) => i !== dated.i)
      .map((i) => columnValues(data, i))
      .filter((values) => isMoneyColumn(values, ".") || isMoneyColumn(values, ","))
      .flat(),
  );
  const money = indexes.filter(
    (i) =>
      i !== dated.i &&
      likelyDateFormats(columnValues(data, i)).length === 0 &&
      isMoneyColumn(columnValues(data, i), decimal) &&
      !BALANCE_HEADER.test(header[i] ?? ""),
  );
  const named = (pattern: RegExp): number | undefined =>
    money.find((i) => pattern.test(header[i] ?? ""));
  const debit = named(DEBIT_HEADER);
  const credit = named(CREDIT_HEADER);
  const signed = named(AMOUNT_HEADER) ?? money[0];

  const amount: AmountColumns | null =
    debit !== undefined && credit !== undefined
      ? { kind: "split", debit, credit }
      : signed !== undefined
        ? { kind: "signed", column: signed, outgoing: "negative" }
        : null;
  if (amount === null) return null;

  const textual = indexes.filter(
    (i) =>
      i !== dated.i && !money.includes(i) && detectDateFormats(columnValues(data, i)).length === 0,
  );
  const worded = textual.filter((i) => mostly(columnValues(data, i), (s) => /\p{L}/u.test(s)));
  const description =
    worded.find((i) => TEXT_HEADER.test(header[i] ?? "")) ??
    textual.find((i) => TEXT_HEADER.test(header[i] ?? "")) ??
    worded[0] ??
    textual[0];
  if (description === undefined) return null;

  return { headerRow, date: dated.i, dateFormat, description: [description], amount, decimal };
};

export const headerSignature = (cells: readonly string[]): string =>
  cells.map((c) => cleanText(c).toLowerCase()).join("\u001f");
