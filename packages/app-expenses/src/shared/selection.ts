import { type Month, monthOf } from "./calendar.ts";
import type { Fingerprint, FingerprintedDebit } from "./fingerprint.ts";
import type { MonthLock, Split } from "./ledger.ts";
import type { DebitRow } from "./statement.ts";
import type { ImportRow } from "./validation.ts";

export type CandidateState =
  | { kind: "new" }
  | { kind: "duplicate" }
  | { kind: "locked"; lock: MonthLock };

export type Candidate = { fingerprint: Fingerprint; row: DebitRow; state: CandidateState };

const stateOf = (
  row: DebitRow,
  fingerprint: Fingerprint,
  existing: ReadonlySet<Fingerprint>,
  lockOf: (month: Month) => MonthLock | null,
): CandidateState => {
  const lock = lockOf(monthOf(row.date));
  if (lock !== null) return { kind: "locked", lock };
  return existing.has(fingerprint) ? { kind: "duplicate" } : { kind: "new" };
};

export const buildCandidates = (
  debits: readonly FingerprintedDebit[],
  existing: ReadonlySet<Fingerprint>,
  lockOf: (month: Month) => MonthLock | null,
): Candidate[] =>
  debits.map(({ row, fingerprint }) => ({
    fingerprint,
    row,
    state: stateOf(row, fingerprint, existing, lockOf),
  }));

export const isSelectable = (candidate: Candidate): boolean => candidate.state.kind === "new";

export const pickPrompt = (candidates: readonly Candidate[], partnerName: string): string => {
  if (candidates.length === 0 || candidates.some(isSelectable)) {
    return `Pick the rows you share with ${partnerName}.`;
  }
  const locked = candidates.filter((c) => c.state.kind === "locked").length;
  if (locked === candidates.length) {
    return "Every row is in a settled month, so there's nothing to import.";
  }
  return locked > 0
    ? "Every row is in a settled month or already imported, so there's nothing to import."
    : "Every row is already imported, so there's nothing to import.";
};

const importable = (candidates: readonly Candidate[], selected: ReadonlySet<Fingerprint>) =>
  candidates.filter((c) => isSelectable(c) && selected.has(c.fingerprint));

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
