import { type Month, monthOf } from "./calendar.ts";
import type { Fingerprint, FingerprintedDebit } from "./fingerprint.ts";
import type { Split } from "./ledger.ts";
import type { DebitRow } from "./statement.ts";
import type { ImportRow } from "./validation.ts";

export type Candidate = { fingerprint: Fingerprint; row: DebitRow; duplicate: boolean };

export const buildCandidates = (
  debits: readonly FingerprintedDebit[],
  existing: ReadonlySet<Fingerprint>,
): Candidate[] =>
  debits.map(({ row, fingerprint }) => ({
    fingerprint,
    row,
    duplicate: existing.has(fingerprint),
  }));

const importable = (candidates: readonly Candidate[], selected: ReadonlySet<Fingerprint>) =>
  candidates.filter((c) => !c.duplicate && selected.has(c.fingerprint));

export const selectionTotal = (
  candidates: readonly Candidate[],
  selected: ReadonlySet<Fingerprint>,
): { count: number; amount: number } => {
  const chosen = importable(candidates, selected);
  return { count: chosen.length, amount: chosen.reduce((sum, c) => sum + c.row.amount, 0) };
};

export type MonthGroup = { month: Month; candidates: Candidate[] };

const newestFirst = (a: Candidate, b: Candidate): number =>
  a.row.date === b.row.date ? b.row.line - a.row.line : a.row.date < b.row.date ? 1 : -1;

export const groupByMonth = (candidates: readonly Candidate[]): MonthGroup[] => {
  const groups = new Map<Month, Candidate[]>();
  for (const c of [...candidates].sort(newestFirst)) {
    const month = monthOf(c.row.date);
    const list = groups.get(month);
    if (list === undefined) groups.set(month, [c]);
    else list.push(c);
  }
  return [...groups].map(([month, list]) => ({ month, candidates: list }));
};

export type SelectionChoices = {
  selected: ReadonlySet<Fingerprint>;
  defaultSplit: Split;
  splits: ReadonlyMap<Fingerprint, Split>;
};

export const toImportRows = (
  candidates: readonly Candidate[],
  choices: SelectionChoices,
): ImportRow[] =>
  importable(candidates, choices.selected).map((c) => ({
    date: c.row.date,
    description: c.row.description,
    amount: c.row.amount,
    split: choices.splits.get(c.fingerprint) ?? choices.defaultSplit,
    fingerprint: c.fingerprint,
  }));
