import { err, ok, type Result } from "@hejmly/core/shared";

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_ROWS = 5000;
export const MAX_CSV_COLUMNS = 60;
export const MAX_CSV_CELL = 2000;

export type CsvRecord = { line: number; cells: string[] };

export type CsvError =
  | { kind: "too_large" }
  | { kind: "not_text" }
  | { kind: "too_many_rows" }
  | { kind: "too_many_columns"; line: number }
  | { kind: "cell_too_long"; line: number }
  | { kind: "unterminated_quote"; line: number };

const decodeWith = (label: string, bytes: Uint8Array, fatal: boolean): string | null => {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
};

export const decodeCsv = (bytes: Uint8Array): Result<string, CsvError> => {
  if (bytes.byteLength > MAX_CSV_BYTES) return err({ kind: "too_large" });
  const [b0, b1] = bytes;
  const text =
    b0 === 0xff && b1 === 0xfe
      ? decodeWith("utf-16le", bytes, true)
      : b0 === 0xfe && b1 === 0xff
        ? decodeWith("utf-16be", bytes, true)
        : (decodeWith("utf-8", bytes, true) ?? decodeWith("windows-1252", bytes, false));
  if (text === null || text.includes("\u0000")) return err({ kind: "not_text" });
  return ok(text);
};

type Limits = { maxRows: number; enforce: boolean };

const tokenize = (
  text: string,
  delimiter: string,
  limits: Limits,
): Result<CsvRecord[], CsvError> => {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let atFieldStart = true;
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;

  const endCell = (): CsvError | null => {
    if (limits.enforce && cell.length > MAX_CSV_CELL)
      return { kind: "cell_too_long", line: recordLine };
    cells.push(cell);
    cell = "";
    atFieldStart = true;
    if (limits.enforce && cells.length > MAX_CSV_COLUMNS) {
      return { kind: "too_many_columns", line: recordLine };
    }
    return null;
  };

  const endRecord = (): CsvError | null => {
    const problem = endCell();
    if (problem !== null) return problem;
    if (cells.some((c) => c.trim().length > 0)) records.push({ line: recordLine, cells });
    cells = [];
    if (records.length > limits.maxRows) return { kind: "too_many_rows" };
    return null;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && atFieldStart) {
      quoted = true;
      atFieldStart = false;
      quoteLine = line;
      continue;
    }
    if (ch === delimiter) {
      const problem = endCell();
      if (problem !== null) return err(problem);
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      const problem = endRecord();
      if (problem !== null) return err(problem);
      line++;
      recordLine = line;
      if (records.length >= limits.maxRows && !limits.enforce) return ok(records);
      continue;
    }
    cell += ch;
    atFieldStart = false;
  }
  if (quoted) return err({ kind: "unterminated_quote", line: quoteLine });
  const problem = endRecord();
  if (problem !== null) return err(problem);
  return ok(records);
};

export const parseCsv = (text: string, delimiter: string): Result<CsvRecord[], CsvError> =>
  tokenize(text, delimiter, { maxRows: MAX_CSV_ROWS, enforce: true });

export const CSV_DELIMITERS = [",", ";", "\t", "|"] as const;
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number];

const SAMPLE_RECORDS = 50;

const modalWidth = (records: readonly CsvRecord[]): { width: number; count: number } => {
  const counts = new Map<number, number>();
  for (const r of records) counts.set(r.cells.length, (counts.get(r.cells.length) ?? 0) + 1);
  let best = { width: 0, count: 0 };
  for (const [width, count] of counts) {
    if (width < 2) continue;
    if (count > best.count || (count === best.count && width > best.width)) best = { width, count };
  }
  return best;
};

export const detectDelimiter = (text: string): CsvDelimiter => {
  type Score = { delimiter: CsvDelimiter; count: number; stray: number; width: number };
  const beats = (a: Score, b: Score): boolean =>
    a.count !== b.count
      ? a.count > b.count
      : a.stray !== b.stray
        ? a.stray < b.stray
        : a.width > b.width;
  let best: Score = { delimiter: ",", count: 0, stray: 0, width: 0 };
  for (const delimiter of CSV_DELIMITERS) {
    const sample = tokenize(text, delimiter, { maxRows: SAMPLE_RECORDS, enforce: false });
    if (sample.kind === "err") continue;
    const { count, width } = modalWidth(sample.value);
    const stray = sample.value.reduce(
      (n, r) => n + r.cells.filter((c) => c.includes('"')).length,
      0,
    );
    const score = { delimiter, count, stray, width };
    if (beats(score, best)) best = score;
  }
  return best.delimiter;
};

const isLabel = (cell: string): boolean => {
  const trimmed = cell.trim();
  return trimmed.length === 0 || (/\p{L}/u.test(trimmed) && !/\d{3}/.test(trimmed));
};

export const isLabelRow = (cells: readonly string[]): boolean =>
  cells.some((c) => c.trim() !== "") && cells.every(isLabel);

export const detectHeaderRow = (records: readonly CsvRecord[]): number | null => {
  const { width } = modalWidth(records);
  const filled = (r: CsvRecord): number => r.cells.filter((c) => c.trim() !== "").length;
  let best: { index: number; filled: number } | null = null;
  for (const [index, r] of records.entries()) {
    if (r.cells.length !== width || !isLabelRow(r.cells)) continue;
    if (best === null || filled(r) > best.filled) best = { index, filled: filled(r) };
  }
  return best?.index ?? null;
};

export const headerCells = (
  records: readonly CsvRecord[],
  headerRow: number | null,
): readonly string[] => (headerRow === null ? [] : (records[headerRow]?.cells ?? []));

export const dataRecords = (
  records: readonly CsvRecord[],
  headerRow: number | null,
): readonly CsvRecord[] => (headerRow === null ? records : records.slice(headerRow + 1));
