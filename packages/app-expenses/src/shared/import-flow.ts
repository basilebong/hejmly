import { err, ok, type Result } from "@hejmly/core/shared";
import { match } from "ts-pattern";
import { type Day, type Month, monthOf } from "./calendar.ts";
import {
  type CsvError,
  type CsvRecord,
  dataRecords,
  decodeCsv,
  detectDelimiter,
  detectHeaderRow,
  headerCells,
  MAX_CSV_BYTES,
  MAX_CSV_COLUMNS,
  MAX_CSV_ROWS,
  parseCsv,
} from "./csv.ts";
import type { Fingerprint } from "./fingerprint.ts";
import type { Split } from "./ledger.ts";
import { parseMoneyInput } from "./money.ts";
import { monthsSentence } from "./present.ts";
import { type Candidate, isSelectable, type SelectionChoices } from "./selection.ts";
import {
  applyMapping,
  type ColumnMapping,
  DATE_FORMATS,
  type DateFormat,
  type DebitRow,
  detectDateFormats,
  detectDecimal,
  isMoneyColumn,
  parseBankDate,
  type RowProblem,
  type StatementRow,
  suggestMapping,
} from "./statement.ts";
import { cleanText, truncate } from "./text.ts";
import { MAX_IMPORT_ROWS } from "./validation.ts";

export type FileProblem =
  | { kind: "too_big"; bytes: number }
  | { kind: "empty" }
  | { kind: "not_csv" }
  | { kind: "unreadable" }
  | { kind: "too_many_rows" }
  | { kind: "too_many_columns"; line: number }
  | { kind: "cell_too_long"; line: number }
  | { kind: "unterminated_quote"; line: number };

export const checkFileSize = (bytes: number): FileProblem | null =>
  bytes > MAX_CSV_BYTES ? { kind: "too_big", bytes } : null;

const MIB = 1024 * 1024;

export const fileSizeLabel = (bytes: number): string => {
  if (bytes < MIB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = (bytes / MIB).toFixed(1);
  return `${mb.endsWith(".0") ? mb.slice(0, -2) : mb} MB`;
};

const fromCsvError = (error: CsvError, bytes: number): FileProblem =>
  match(error)
    .with({ kind: "too_large" }, (): FileProblem => ({ kind: "too_big", bytes }))
    .with({ kind: "not_text" }, (): FileProblem => ({ kind: "not_csv" }))
    .with({ kind: "too_many_rows" }, (): FileProblem => ({ kind: "too_many_rows" }))
    .with(
      { kind: "too_many_columns" },
      ({ line }): FileProblem => ({
        kind: "too_many_columns",
        line,
      }),
    )
    .with({ kind: "cell_too_long" }, ({ line }): FileProblem => ({ kind: "cell_too_long", line }))
    .with(
      { kind: "unterminated_quote" },
      ({ line }): FileProblem => ({
        kind: "unterminated_quote",
        line,
      }),
    )
    .exhaustive();

export const readStatement = (bytes: Uint8Array): Result<CsvRecord[], FileProblem> => {
  const text = decodeCsv(bytes);
  if (text.kind === "err") return err(fromCsvError(text.error, bytes.byteLength));
  const parsed = parseCsv(text.value, detectDelimiter(text.value));
  if (parsed.kind === "err") return err(fromCsvError(parsed.error, bytes.byteLength));
  if (parsed.value.length === 0) return err({ kind: "empty" });
  if (parsed.value.every((r) => r.cells.length < 2)) return err({ kind: "not_csv" });
  return ok(parsed.value);
};

export const fileProblemMessage = (problem: FileProblem): string =>
  match(problem)
    .with(
      { kind: "too_big" },
      ({ bytes }) =>
        `This file is ${fileSizeLabel(bytes)}. The limit is ${fileSizeLabel(MAX_CSV_BYTES)}. Export a shorter date range and try again.`,
    )
    .with(
      { kind: "not_csv" },
      () => "This doesn't look like a CSV file. In your banking app, export the statement as CSV.",
    )
    .with({ kind: "unreadable" }, () => "Couldn't read this file. Try exporting it again.")
    .with({ kind: "empty" }, () => "This file is empty.")
    .with(
      { kind: "too_many_rows" },
      () =>
        `This file has more than ${MAX_CSV_ROWS} rows. Export a shorter date range and try again.`,
    )
    .with(
      { kind: "too_many_columns" },
      ({ line }) =>
        `Line ${line} has more than ${MAX_CSV_COLUMNS} columns. This doesn't look like a bank statement.`,
    )
    .with(
      { kind: "cell_too_long" },
      ({ line }) => `Line ${line} has a value too long to read. Try exporting the file again.`,
    )
    .with(
      { kind: "unterminated_quote" },
      ({ line }) =>
        `A quote that opens on line ${line} never closes. Try exporting the file again.`,
    )
    .exhaustive();

const valuesOf = (records: readonly CsvRecord[], column: number): string[] =>
  records.map((r) => r.cells[column] ?? "");

const dateFormatsOf = (values: readonly string[]): DateFormat[] => {
  const strict = detectDateFormats(values);
  if (strict.length > 0) return strict;
  const counts = DATE_FORMATS.map((format) => ({
    format,
    count: values.filter((s) => parseBankDate(s, format) !== null).length,
  }));
  const best = Math.max(...counts.map((c) => c.count));
  return best === 0 ? [] : counts.filter((c) => c.count === best).map((c) => c.format);
};

const redetectDateFormat = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
): ColumnMapping => {
  const formats = dateFormatsOf(valuesOf(dataRecords(records, mapping.headerRow), mapping.date));
  const [first] = formats;
  if (first === undefined || formats.includes(mapping.dateFormat)) return mapping;
  return { ...mapping, dateFormat: first };
};

const countWhere = (values: readonly string[], test: (s: string) => boolean): number =>
  values.filter((s) => s.trim() !== "" && test(s)).length;

const bestColumn = (
  columns: readonly number[],
  score: (column: number) => number,
): number | undefined => {
  let best: { column: number; score: number } | undefined;
  for (const column of columns) {
    const value = score(column);
    if (value > 0 && (best === undefined || value > best.score)) best = { column, score: value };
  }
  return best?.column;
};

const fallbackMapping = (records: readonly CsvRecord[]): ColumnMapping => {
  const headerRow = detectHeaderRow(records);
  const data = dataRecords(records, headerRow);
  const columns = columnChoices(records, headerRow).map((c) => c.column);
  const dateScore = (column: number): number => {
    const values = valuesOf(data, column);
    const [format] = dateFormatsOf(values);
    return format === undefined ? 0 : countWhere(values, (s) => parseBankDate(s, format) !== null);
  };
  const date = bestColumn(columns, dateScore) ?? 0;
  const others = columns.filter((c) => c !== date);
  const decimal = detectDecimal(others.flatMap((c) => valuesOf(data, c)));
  const moneyScore = (column: number): number =>
    countWhere(
      valuesOf(data, column),
      (s) => parseMoneyInput(s, { decimal, digits: 2 }).kind === "ok",
    );
  const amountColumn = bestColumn(others, moneyScore) ?? others[1] ?? others[0] ?? date;
  const description = others.find((c) => c !== amountColumn) ?? others[0] ?? date;
  const base: ColumnMapping = {
    headerRow,
    date,
    dateFormat: "YYYY-MM-DD",
    description: [description],
    amount: { kind: "signed", column: amountColumn, outgoing: "negative" },
    decimal,
  };
  return redetectDateFormat(records, {
    ...base,
    amount: {
      kind: "signed",
      column: amountColumn,
      outgoing: guessOutgoing(records, base, amountColumn),
    },
  });
};

export const draftMapping = (records: readonly CsvRecord[]): ColumnMapping => {
  const suggested = suggestMapping(records);
  if (suggested === null) return fallbackMapping(records);
  const amount = suggested.amount;
  return amount.kind === "signed"
    ? {
        ...suggested,
        amount: { ...amount, outgoing: guessOutgoing(records, suggested, amount.column) },
      }
    : suggested;
};

export type MappingProblem =
  | { kind: "no_rows" }
  | { kind: "no_debits"; credits: number; signed: boolean };

export const mappingProblemMessage = (problem: MappingProblem): string =>
  match(problem)
    .with(
      { kind: "no_rows" },
      () => "No rows could be read with these columns. Check the header row and the date column.",
    )
    .with(
      { kind: "no_debits" },
      ({ credits, signed }) =>
        `${credits === 1 ? "The only row is" : `All ${credits} rows are`} money coming in. Only payments out can be imported.${signed ? " If your bank shows payments as positive numbers, change “Money out looks like” below." : ""}`,
    )
    .exhaustive();

export type UnreadLine = { line: number; problem: RowProblem; label: string; text: string };

export type ReadRow = Exclude<StatementRow, { kind: "invalid" }>;

export type StatementPreview = {
  read: number;
  credits: number;
  debits: DebitRow[];
  sample: ReadRow[];
  unread: UnreadLine[];
  problem: MappingProblem | null;
};

const LABEL_MAX = 40;
const LINE_TEXT_MAX = 120;
const SAMPLE_MAX = 40;

const cleanCells = (cells: readonly string[]): string[] =>
  cells.map((c) => cleanText(c)).filter((c) => c.length > 0);

const PREVIEW_ROWS = 3;

export const previewStatement = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  digits: number,
): StatementPreview => {
  const rows = applyMapping(records, mapping, digits);
  const byLine = new Map(records.map((r) => [r.line, r.cells]));
  const debits: DebitRow[] = [];
  const read: ReadRow[] = [];
  const unread: UnreadLine[] = [];
  for (const row of rows) {
    if (row.kind === "invalid") {
      const cells = byLine.get(row.line) ?? [];
      const described = cleanCells(mapping.description.map((i) => cells[i] ?? ""));
      const label = described.join(" · ") || (cleanCells(cells)[0] ?? "");
      unread.push({
        line: row.line,
        problem: row.problem,
        label: truncate(label, LABEL_MAX),
        text: truncate(cleanCells(cells).join(" · "), LINE_TEXT_MAX),
      });
      continue;
    }
    read.push(row);
    if (row.kind === "debit") debits.push(row);
  }
  const credits = read.length - debits.length;
  const problem: MappingProblem | null =
    read.length === 0
      ? { kind: "no_rows" }
      : debits.length === 0
        ? { kind: "no_debits", credits, signed: mapping.amount.kind === "signed" }
        : null;
  return {
    read: read.length,
    credits,
    debits,
    sample: read.slice(0, PREVIEW_ROWS),
    unread,
    problem,
  };
};

const problemPhrase = (problem: RowProblem): string =>
  match(problem)
    .with("columns", () => "has too few columns")
    .with("date", () => "has no date")
    .with("amount", () => "has no amount")
    .with("zero_amount", () => "has an amount of zero")
    .with("description", () => "has no description")
    .exhaustive();

export const unreadReason = (u: UnreadLine): string =>
  u.label.length > 0
    ? `Line ${u.line} “${u.label}” ${problemPhrase(u.problem)}.`
    : `Line ${u.line} ${problemPhrase(u.problem)}.`;

export const unreadSummary = (count: number): string =>
  `${count} ${count === 1 ? "line" : "lines"} couldn't be read`;

export type ColumnChoice = { column: number; name: string; samples: string[] };

const SAMPLES = 2;

const samplesOf = (records: readonly CsvRecord[], column: number): string[] => {
  const out: string[] = [];
  for (const r of records) {
    const value = truncate(cleanText(r.cells[column] ?? ""), SAMPLE_MAX);
    if (value.length > 0 && !out.includes(value)) out.push(value);
    if (out.length === SAMPLES) break;
  }
  return out;
};

export const columnChoices = (
  records: readonly CsvRecord[],
  headerRow: number | null,
): ColumnChoice[] => {
  const header = headerCells(records, headerRow);
  const data = dataRecords(records, headerRow);
  const width = Math.max(header.length, ...data.map((r) => r.cells.length));
  return Array.from({ length: Math.min(width, MAX_CSV_COLUMNS) }, (_, column) => {
    const name = truncate(cleanText(header[column] ?? ""), SAMPLE_MAX);
    return {
      column,
      name: name.length > 0 ? name : `Column ${column + 1}`,
      samples: samplesOf(data, column),
    };
  });
};

export type HeaderChoice = { index: number; line: number; text: string };

export const HEADER_CHOICES = 15;

export const headerChoices = (
  records: readonly CsvRecord[],
  limit = HEADER_CHOICES,
): HeaderChoice[] =>
  records.slice(0, limit).map((r, index) => ({
    index,
    line: r.line,
    text: truncate(cleanCells(r.cells).join(" · "), LINE_TEXT_MAX),
  }));

export type ColumnRole = "date" | "description" | "amount" | "debit" | "credit";

export const columnFor = (mapping: ColumnMapping, role: ColumnRole): number | null => {
  const amount = mapping.amount;
  return match(role)
    .with("date", () => mapping.date)
    .with("description", () => mapping.description[0] ?? null)
    .with("amount", () => (amount.kind === "signed" ? amount.column : null))
    .with("debit", () => (amount.kind === "split" ? amount.debit : null))
    .with("credit", () => (amount.kind === "split" ? amount.credit : null))
    .exhaustive();
};

const ROLES: readonly ColumnRole[] = ["date", "description", "amount", "debit", "credit"];

export const roleOf = (mapping: ColumnMapping, column: number): ColumnRole | null => {
  if (mapping.description.includes(column)) return "description";
  return ROLES.find((role) => columnFor(mapping, role) === column) ?? null;
};

export const roleLabel = (role: ColumnRole): string =>
  match(role)
    .with("date", () => "Date")
    .with("description", () => "Description")
    .with("amount", () => "Amount")
    .with("debit", () => "Money out")
    .with("credit", () => "Money in")
    .exhaustive();

const isNegativeAmount = (raw: string, decimal: "." | ","): boolean => {
  const parsed = parseMoneyInput(raw, { decimal, digits: 2 });
  return parsed.kind === "ok" && parsed.value < 0;
};

const guessOutgoing = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  column: number,
): "negative" | "positive" =>
  valuesOf(dataRecords(records, mapping.headerRow), column).some((s) =>
    isNegativeAmount(s, mapping.decimal),
  )
    ? "negative"
    : "positive";

const withRole = (mapping: ColumnMapping, role: ColumnRole, column: number): ColumnMapping => {
  const amount = mapping.amount;
  return match(role)
    .with("date", (): ColumnMapping => ({ ...mapping, date: column }))
    .with("description", (): ColumnMapping => {
      const previous = mapping.description[0];
      return {
        ...mapping,
        description:
          previous === undefined
            ? [column]
            : mapping.description.map((c) => (c === previous ? column : c)),
      };
    })
    .with(
      "amount",
      (): ColumnMapping =>
        amount.kind === "signed" ? { ...mapping, amount: { ...amount, column } } : mapping,
    )
    .with(
      "debit",
      (): ColumnMapping =>
        amount.kind === "split" ? { ...mapping, amount: { ...amount, debit: column } } : mapping,
    )
    .with(
      "credit",
      (): ColumnMapping =>
        amount.kind === "split" ? { ...mapping, amount: { ...amount, credit: column } } : mapping,
    )
    .exhaustive();
};

export const assignColumn = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  role: ColumnRole,
  column: number,
): ColumnMapping => {
  const previous = columnFor(mapping, role);
  if (previous === null || previous === column) return mapping;
  const holder = roleOf(mapping, column);
  const swapped =
    holder === null || holder === role ? mapping : withRole(mapping, holder, previous);
  const assigned = withRole(swapped, role, column);
  const amount = assigned.amount;
  const guessed: ColumnMapping =
    role === "amount" && amount.kind === "signed"
      ? { ...assigned, amount: { ...amount, outgoing: guessOutgoing(records, assigned, column) } }
      : assigned;
  return redetectDateFormat(records, guessed);
};

const isMoneyAt = (records: readonly CsvRecord[], column: number, decimal: "." | ","): boolean =>
  isMoneyColumn(valuesOf(records, column), decimal);

export type AmountMode = ColumnMapping["amount"]["kind"];

export const setAmountMode = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  mode: AmountMode,
): ColumnMapping => {
  const amount = mapping.amount;
  if (amount.kind === mode) return mapping;
  if (amount.kind === "split") {
    return {
      ...mapping,
      amount: {
        kind: "signed",
        column: amount.debit,
        outgoing: guessOutgoing(records, mapping, amount.debit),
      },
    };
  }
  const data = dataRecords(records, mapping.headerRow);
  const used = new Set([mapping.date, ...mapping.description, amount.column]);
  const free = columnChoices(records, mapping.headerRow)
    .map((c) => c.column)
    .filter((c) => !used.has(c));
  const credit = free.find((c) => isMoneyAt(data, c, mapping.decimal)) ?? free[0] ?? amount.column;
  return { ...mapping, amount: { kind: "split", debit: amount.column, credit } };
};

export const setHeaderRow = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  headerRow: number | null,
): ColumnMapping => redetectDateFormat(records, { ...mapping, headerRow });

export type DateOrderQuestion = {
  example: string;
  options: { format: DateFormat; day: Day }[];
};

const dateToken = (raw: string): string => raw.trim().split(/[\sT]/)[0] ?? "";

export const dateOrderQuestion = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
): DateOrderQuestion | null => {
  const values = valuesOf(dataRecords(records, mapping.headerRow), mapping.date);
  const formats = dateFormatsOf(values);
  if (formats.length < 2) return null;
  for (const raw of values) {
    const options = formats.flatMap((format) => {
      const day = parseBankDate(raw, format);
      return day === null ? [] : [{ format, day }];
    });
    if (new Set(options.map((o) => o.day)).size > 1) return { example: dateToken(raw), options };
  }
  return null;
};

export const dateOrderName = (format: DateFormat): string =>
  match(format)
    .with("YYYY-MM-DD", "YYYY/MM/DD", () => "year/month/day")
    .with("DD.MM.YYYY", "DD.MM.YY", "DD/MM/YYYY", "DD-MM-YYYY", () => "day/month/year")
    .with("MM/DD/YYYY", () => "month/day/year")
    .exhaustive();

const amountColumns = (mapping: ColumnMapping): number[] =>
  mapping.amount.kind === "signed"
    ? [mapping.amount.column]
    : [mapping.amount.debit, mapping.amount.credit];

const amountValues = (records: readonly CsvRecord[], mapping: ColumnMapping): string[] => {
  const data = dataRecords(records, mapping.headerRow);
  return amountColumns(mapping)
    .flatMap((c) => valuesOf(data, c))
    .map((s) => cleanText(s))
    .filter((s) => s.length > 0);
};

const unsigned = (raw: string): string =>
  raw
    .replaceAll("−", "-")
    .replace(/^\((.*)\)$/, "$1")
    .replace(/^[-+]\s*/, "")
    .replace(/\s*-$/, "")
    .trim();

export const amountExample = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
): string | null => {
  const [first] = amountValues(records, mapping);
  return first === undefined ? null : unsigned(first);
};

export const decimalExample = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
): string | null => amountValues(records, mapping).find((s) => /[.,]\d{1,2}\D*$/.test(s)) ?? null;

export type Picks = {
  selected: ReadonlySet<Fingerprint>;
  splits: ReadonlyMap<Fingerprint, Split>;
};

export const EMPTY_PICKS: Picks = { selected: new Set(), splits: new Map() };

export const toggleCandidate = (picks: Picks, candidate: Candidate, checked: boolean): Picks => {
  if (!isSelectable(candidate)) return picks;
  const selected = new Set(picks.selected);
  if (checked) selected.add(candidate.fingerprint);
  else selected.delete(candidate.fingerprint);
  return { ...picks, selected };
};

export const splitCandidate = (picks: Picks, candidate: Candidate, split: Split): Picks => {
  if (!isSelectable(candidate)) return picks;
  const splits = new Map(picks.splits);
  splits.set(candidate.fingerprint, split);
  return { ...toggleCandidate(picks, candidate, true), splits };
};

export type GroupCheckState = {
  checked: boolean | "indeterminate";
  selected: number;
  selectable: number;
};

export const groupCheckState = (
  candidates: readonly Candidate[],
  selected: ReadonlySet<Fingerprint>,
): GroupCheckState => {
  const selectable = candidates.filter(isSelectable);
  const count = selectable.filter((c) => selected.has(c.fingerprint)).length;
  const checked =
    count === 0 ? false : count === selectable.length ? true : ("indeterminate" as const);
  return { checked, selected: count, selectable: selectable.length };
};

export const selectGroup = (
  picks: Picks,
  candidates: readonly Candidate[],
  checked: boolean,
): Picks => {
  const selected = new Set(picks.selected);
  for (const c of candidates) {
    if (!isSelectable(c)) continue;
    if (checked) selected.add(c.fingerprint);
    else selected.delete(c.fingerprint);
  }
  return { ...picks, selected };
};

export const candidateNote = (
  candidate: Candidate,
  name: (month: Month) => string,
): string | null =>
  match(candidate.state)
    .with({ kind: "new" }, () => null)
    .with({ kind: "duplicate" }, () => "Already imported")
    .with({ kind: "locked" }, () => `In settled ${name(monthOf(candidate.row.date))}`)
    .exhaustive();

export const unselectableNote = (candidates: readonly Candidate[]): string => {
  if (candidates.every((c) => c.state.kind === "locked")) return "Settled";
  if (candidates.every((c) => c.state.kind === "duplicate")) return "Already imported";
  return "Imported or settled";
};

export type SplitCounts = { equal: number; income: number };

export const splitCounts = (
  candidates: readonly Candidate[],
  choices: SelectionChoices,
): SplitCounts => {
  const counts = { equal: 0, income: 0 };
  for (const c of candidates) {
    if (!isSelectable(c) || !choices.selected.has(c.fingerprint)) continue;
    const split = choices.splits.get(c.fingerprint) ?? choices.defaultSplit;
    counts[split] += 1;
  }
  return counts;
};

export const paidBySentence = (payer: string, counts: SplitCounts): string =>
  [
    `Paid by ${payer}`,
    ...(counts.equal > 0 ? [`${counts.equal} × 50/50`] : []),
    ...(counts.income > 0 ? [`${counts.income} × by salary`] : []),
  ].join(" · ");

const decimalString = (minor: number, digits: number): string => {
  if (digits === 0) return String(minor);
  const padded = String(minor).padStart(digits + 1, "0");
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
};

export const filterCandidates = (
  candidates: readonly Candidate[],
  query: string,
  digits: number,
): Candidate[] => {
  const q = cleanText(query).toLowerCase();
  if (q.length === 0) return [...candidates];
  const amountQuery = q.replaceAll(",", ".");
  return candidates.filter(
    (c) =>
      c.row.description.toLowerCase().includes(q) ||
      decimalString(c.row.amount, digits).includes(amountQuery),
  );
};

export const importLimitMessage = (count: number): string | null =>
  count > MAX_IMPORT_ROWS
    ? `You picked ${count} rows. Import at most ${MAX_IMPORT_ROWS} at a time: untick some, import them, then import the file again for the rest.`
    : null;

export const affectedMonths = (rows: readonly { date: Day }[]): Month[] =>
  [...new Set(rows.map((r) => monthOf(r.date)))].sort();

export const importedMessage = (
  created: number,
  months: readonly Month[],
  name: (month: Month) => string,
): string =>
  `Imported ${created} ${created === 1 ? "expense" : "expenses"} into ${monthsSentence(months, name)}`;

export const skippedMessage = (skipped: number): string =>
  skipped === 1
    ? "1 row was already there and was skipped."
    : `${skipped} rows were already there and were skipped.`;
