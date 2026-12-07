import {
  affectedMonths,
  buildCandidates,
  type Candidate,
  type ColumnMapping,
  type CsvRecord,
  type FingerprintedDebit,
  filterCandidates,
  fingerprintDebits,
  groupByMonth,
  type Household,
  ImportInputSchema,
  importedMessage,
  importLimitMessage,
  isSelectable,
  type Month,
  type MonthLock,
  monthNamer,
  type Picks,
  paidBySentence,
  partnerOf,
  pickPrompt,
  previewStatement,
  type Split,
  selectionTotal,
  skippedMessage,
  splitCounts,
  toImportRows,
} from "@hejmly/app-expenses/shared";
import {
  ImportBar,
  LiveSummary,
  money,
  monthName,
  StatementPicker,
  StatementSkeleton,
} from "@hejmly/app-expenses/ui";
import type { UserId } from "@hejmly/core/shared";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type Dispatch, type ReactElement, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import * as v from "valibot";

import { importMutation } from "../cache.ts";
import { useExpensesCacheEnv } from "../env.ts";
import { knownFingerprintsQuery } from "./queries.ts";
import type { ImportAction } from "./state.ts";

const StepProblem = ({
  title,
  hint,
  onRetry,
}: {
  title: string;
  hint: string;
  onRetry: () => void;
}): ReactElement => (
  <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
    <WarningCircleIcon size={40} weight="fill" className="text-slate-300" aria-hidden="true" />
    <div role="alert">
      <p className="text-base font-medium text-slate-900">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{hint}</p>
    </div>
    <button
      type="button"
      onClick={onRetry}
      className="flex min-h-11 items-center justify-center rounded-2xl bg-slate-900 px-6 text-base font-medium text-white transition active:scale-[0.98] motion-reduce:active:scale-100"
    >
      Try again
    </button>
  </div>
);

const useFingerprints = (
  records: readonly CsvRecord[],
  mapping: ColumnMapping,
  digits: number,
  debits: FingerprintedDebit[] | null,
  dispatch: Dispatch<ImportAction>,
): { failed: boolean; retry: () => void } => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (debits !== null || failed) return;
    let live = true;
    fingerprintDebits(previewStatement(records, mapping, digits).debits).then(
      (computed) => {
        if (live) dispatch({ kind: "fingerprinted", mapping, debits: computed });
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [records, mapping, digits, debits, dispatch, failed]);
  return { failed, retry: () => setFailed(false) };
};

type PickStepProps = {
  household: Household;
  currentMonth: Month;
  owner: UserId;
  defaultSplit: Split;
  records: readonly CsvRecord[];
  mapping: ColumnMapping;
  digits: number;
  debits: FingerprintedDebit[] | null;
  picks: Picks;
  locks: ReadonlyMap<Month, MonthLock>;
  dispatch: Dispatch<ImportAction>;
};

const SELECT_ALL = "[data-select-all]:not(:disabled)";

export const PickStep = ({
  household,
  currentMonth,
  owner,
  defaultSplit,
  records,
  mapping,
  digits,
  debits,
  picks,
  locks,
  dispatch,
}: PickStepProps): ReactElement => {
  const env = useExpensesCacheEnv();
  const navigate = useNavigate();
  const known = useQuery(knownFingerprintsQuery(owner));
  const hashing = useFingerprints(records, mapping, digits, debits, dispatch);
  const submit = useMutation(importMutation(env));
  const [query, setQuery] = useState("");
  const currency = household.currency;
  const partner = partnerOf(household);

  const candidates = useMemo(
    () =>
      debits === null || known.data === undefined
        ? null
        : buildCandidates(debits, new Set(known.data), (month) => locks.get(month) ?? null),
    [debits, known.data, locks],
  );
  const groups = useMemo(
    () => groupByMonth(filterCandidates(candidates ?? [], query, digits)),
    [candidates, query, digits],
  );

  const onToggle = useCallback(
    (candidate: Candidate, checked: boolean) => dispatch({ kind: "toggle", candidate, checked }),
    [dispatch],
  );
  const onSplit = useCallback(
    (candidate: Candidate, split: Split) => dispatch({ kind: "split_row", candidate, split }),
    [dispatch],
  );
  const onSelectGroup = useCallback(
    (list: readonly Candidate[], checked: boolean) =>
      dispatch({ kind: "select_group", candidates: list, checked }),
    [dispatch],
  );

  if (hashing.failed) {
    return (
      <StepProblem
        title="Couldn't check this file"
        hint="This browser couldn't compare the rows on this device."
        onRetry={hashing.retry}
      />
    );
  }
  if (known.isError) {
    return (
      <StepProblem
        title="Couldn't check what's already imported"
        hint="Check your connection and try again. Nothing was sent."
        onRetry={() => void known.refetch()}
      />
    );
  }
  if (candidates === null) return <StatementSkeleton />;

  const choices = { ...picks, defaultSplit };
  const total = selectionTotal(candidates, picks.selected);
  const visible = new Set(groups.flatMap((g) => g.candidates.map((c) => c.fingerprint)));
  const hidden = [...picks.selected].filter((f) => !visible.has(f)).length;
  const limit = importLimitMessage(total.count);
  const payer = owner === household.me ? "you" : partner.name;
  const amount = money(total.amount, currency);

  const pickable = candidates.some(isSelectable);

  const label = submit.isPending
    ? "Importing…"
    : !pickable
      ? "Nothing to import"
      : total.count === 0
        ? "Pick at least one row"
        : `Import ${total.count} · ${amount}${hidden > 0 ? ` (${hidden} hidden by search)` : ""}`;

  const finish = (created: number, skipped: number, months: Month[]): void => {
    if (created > 0) {
      toast.success(importedMessage(created, months, monthNamer(currentMonth, monthName)));
    }
    if (skipped > 0) toast.info(skippedMessage(skipped));
    const newest = months.at(-1);
    if (newest === undefined) return;
    void navigate({ to: "/expenses/$month", params: { month: newest }, replace: true });
  };

  const press = (): void => {
    if (submit.isPending) return;
    if (total.count === 0) {
      document.querySelector<HTMLElement>(SELECT_ALL)?.focus();
      toast.info(pickPrompt(candidates, partner.name));
      return;
    }
    if (limit !== null) return;
    const parsed = v.safeParse(ImportInputSchema, {
      paidBy: owner,
      rows: toImportRows(candidates, choices),
    });
    if (!parsed.success) {
      toast.error(parsed.issues[0]?.message ?? "Some rows can't be imported.");
      return;
    }
    const input = parsed.output;
    submit.mutate(
      { input, key: crypto.randomUUID() },
      {
        onSuccess: (outcome) =>
          finish(outcome.created, outcome.skipped, affectedMonths(input.rows)),
      },
    );
  };

  return (
    <>
      <StatementPicker
        groups={groups}
        picks={picks}
        defaultSplit={defaultSplit}
        currency={currency}
        query={query}
        onQuery={setQuery}
        onToggle={onToggle}
        onSplit={onSplit}
        onSelectGroup={onSelectGroup}
        busy={submit.isPending}
      />
      <LiveSummary text={`${total.count} selected, ${amount}`} />
      <ImportBar
        label={label}
        onPress={press}
        summary={
          !pickable
            ? pickPrompt(candidates, partner.name)
            : total.count === 0
              ? null
              : paidBySentence(payer, splitCounts(candidates, choices))
        }
        message={limit}
        inactive={total.count === 0 || limit !== null}
        busy={submit.isPending}
      />
    </>
  );
};
