import {
  type Candidate,
  type ColumnMapping,
  type CsvRecord,
  dateOrderQuestion,
  draftMapping,
  EMPTY_PICKS,
  type FileProblem,
  type FingerprintedDebit,
  type Picks,
  previewStatement,
  type Split,
  selectGroup,
  splitCandidate,
  toggleCandidate,
} from "@hejmly/app-expenses/shared";
import type { Result, UserId } from "@hejmly/core/shared";
import { match } from "ts-pattern";

export type ChosenFile =
  | { kind: "reading"; name: string; size: number; token: number }
  | { kind: "ready"; name: string; size: number; records: CsvRecord[] }
  | { kind: "problem"; name: string; size: number; problem: FileProblem };

export type ImportStep =
  | { kind: "choose" }
  | { kind: "columns" }
  | { kind: "pick"; debits: FingerprintedDebit[] | null; picks: Picks };

export type ImportState = {
  file: ChosenFile | null;
  owner: UserId | null;
  split: Split;
  tried: boolean;
  mapping: ColumnMapping | null;
  remembered: boolean;
  step: ImportStep;
};

export const INITIAL_IMPORT: ImportState = {
  file: null,
  owner: null,
  split: "equal",
  tried: false,
  mapping: null,
  remembered: false,
  step: { kind: "choose" },
};

export type ImportAction =
  | { kind: "file_reading"; name: string; size: number; token: number }
  | { kind: "file_read"; token: number; result: Result<CsvRecord[], FileProblem> }
  | { kind: "file_rejected"; name: string; size: number; problem: FileProblem }
  | { kind: "owner"; owner: UserId }
  | { kind: "split"; split: Split }
  | { kind: "tried" }
  | { kind: "start"; saved: ColumnMapping | null; digits: number }
  | { kind: "back" }
  | { kind: "change_columns" }
  | { kind: "mapping"; mapping: ColumnMapping }
  | { kind: "columns_done" }
  | { kind: "fingerprinted"; mapping: ColumnMapping; debits: FingerprintedDebit[] }
  | { kind: "toggle"; candidate: Candidate; checked: boolean }
  | { kind: "split_row"; candidate: Candidate; split: Split }
  | { kind: "select_group"; candidates: readonly Candidate[]; checked: boolean };

const PICKING: ImportStep = { kind: "pick", debits: null, picks: EMPTY_PICKS };

const withPicks = (state: ImportState, update: (picks: Picks) => Picks): ImportState =>
  state.step.kind === "pick"
    ? { ...state, step: { ...state.step, picks: update(state.step.picks) } }
    : state;

const start = (state: ImportState, saved: ColumnMapping | null, digits: number): ImportState => {
  if (state.step.kind !== "choose" || state.file?.kind !== "ready") return state;
  if (state.mapping !== null) {
    return { ...state, step: state.remembered ? PICKING : { kind: "columns" } };
  }
  const records = state.file.records;
  const preview = saved === null ? null : previewStatement(records, saved, digits);
  if (
    saved !== null &&
    preview?.problem === null &&
    preview.unread.length === 0 &&
    dateOrderQuestion(records, saved) === null
  ) {
    return { ...state, mapping: saved, remembered: true, step: PICKING };
  }
  return { ...state, mapping: draftMapping(records), remembered: false, step: { kind: "columns" } };
};

const back = (state: ImportState): ImportState =>
  match(state.step)
    .with({ kind: "choose" }, () => state)
    .with({ kind: "columns" }, (): ImportState => ({ ...state, step: { kind: "choose" } }))
    .with(
      { kind: "pick" },
      (): ImportState => ({
        ...state,
        step: state.remembered ? { kind: "choose" } : { kind: "columns" },
      }),
    )
    .exhaustive();

export const importReducer = (state: ImportState, action: ImportAction): ImportState =>
  match(action)
    .with(
      { kind: "file_reading" },
      ({ name, size, token }): ImportState => ({
        ...state,
        file: { kind: "reading", name, size, token },
        mapping: null,
        remembered: false,
      }),
    )
    .with({ kind: "file_read" }, ({ token, result }): ImportState => {
      const file = state.file;
      if (file?.kind !== "reading" || file.token !== token) return state;
      const { name, size } = file;
      return {
        ...state,
        file:
          result.kind === "ok"
            ? { kind: "ready", name, size, records: result.value }
            : { kind: "problem", name, size, problem: result.error },
      };
    })
    .with(
      { kind: "file_rejected" },
      ({ name, size, problem }): ImportState => ({
        ...state,
        file: { kind: "problem", name, size, problem },
        mapping: null,
        remembered: false,
      }),
    )
    .with({ kind: "owner" }, ({ owner }): ImportState => ({ ...state, owner }))
    .with({ kind: "split" }, ({ split }): ImportState => ({ ...state, split }))
    .with({ kind: "tried" }, (): ImportState => ({ ...state, tried: true }))
    .with({ kind: "start" }, ({ saved, digits }) => start(state, saved, digits))
    .with({ kind: "back" }, () => back(state))
    .with(
      { kind: "change_columns" },
      (): ImportState =>
        state.step.kind === "pick"
          ? { ...state, remembered: false, step: { kind: "columns" } }
          : state,
    )
    .with(
      { kind: "mapping" },
      ({ mapping }): ImportState => (state.step.kind === "columns" ? { ...state, mapping } : state),
    )
    .with(
      { kind: "columns_done" },
      (): ImportState => (state.step.kind === "columns" ? { ...state, step: PICKING } : state),
    )
    .with({ kind: "fingerprinted" }, ({ mapping, debits }): ImportState => {
      const step = state.step;
      if (step.kind !== "pick" || step.debits !== null || mapping !== state.mapping) return state;
      return { ...state, step: { ...step, debits } };
    })
    .with({ kind: "toggle" }, ({ candidate, checked }) =>
      withPicks(state, (p) => toggleCandidate(p, candidate, checked)),
    )
    .with({ kind: "split_row" }, ({ candidate, split }) =>
      withPicks(state, (p) => splitCandidate(p, candidate, split)),
    )
    .with({ kind: "select_group" }, ({ candidates, checked }) =>
      withPicks(state, (p) => selectGroup(p, candidates, checked)),
    )
    .exhaustive();
