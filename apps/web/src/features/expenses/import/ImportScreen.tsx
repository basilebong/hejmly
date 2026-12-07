import {
  checkFileSize,
  type Household,
  ledgerLocks,
  type Month,
  type MonthLock,
  minorDigits,
  partnerOf,
  readStatement,
} from "@hejmly/app-expenses/shared";
import { ImportStepHeader, StatementSkeleton } from "@hejmly/app-expenses/ui";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactElement, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { FocusFrame } from "@/components/AppFrame";
import { ConfirmDrawer } from "@/components/ConfirmDrawer";
import { overviewQuery } from "../cache.ts";
import { useExpensesCacheEnv } from "../env.ts";
import { ChooseStep } from "./ChooseStep.tsx";
import { ColumnsStep } from "./ColumnsStep.tsx";
import { findSavedLayout, saveLayout } from "./layouts.ts";
import { PickStep } from "./PickStep.tsx";
import { INITIAL_IMPORT, importReducer } from "./state.ts";

export const ImportScreen = (): ReactElement => {
  const env = useExpensesCacheEnv();
  const navigate = useNavigate();
  const overview = useQuery(overviewQuery(env));
  const leave = (): void => void navigate({ to: "/expenses" });
  const ledger = overview.data?.ledger;
  const locks = useMemo(
    () => (ledger === undefined ? new Map<Month, MonthLock>() : ledgerLocks(ledger)),
    [ledger],
  );

  if (overview.data !== undefined) {
    const { currency, me, partners, currentMonth } = overview.data;
    return (
      <ImportFlow
        household={{ currency, me, partners }}
        currentMonth={currentMonth}
        locks={locks}
        onLeave={leave}
      />
    );
  }

  return (
    <FocusFrame>
      <ImportStepHeader
        step={1}
        title="Import a statement"
        subtitle="Step 1 of 3"
        backLabel="Back to expenses"
        onBack={leave}
        onCancel={null}
      />
      {overview.isError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <WarningCircleIcon
            size={40}
            weight="fill"
            className="text-slate-300"
            aria-hidden="true"
          />
          <div role="alert">
            <p className="text-base font-medium text-slate-900">Couldn't load expenses</p>
            <p className="mt-1 text-sm text-slate-500">Check your connection and try again.</p>
          </div>
          <button
            type="button"
            onClick={() => void overview.refetch()}
            className="flex min-h-11 items-center justify-center rounded-2xl bg-slate-900 px-6 text-base font-medium text-white transition active:scale-[0.98] motion-reduce:active:scale-100"
          >
            Try again
          </button>
        </div>
      ) : (
        <StatementSkeleton />
      )}
    </FocusFrame>
  );
};

const ImportFlow = ({
  household,
  currentMonth,
  locks,
  onLeave,
}: {
  household: Household;
  currentMonth: Month;
  locks: ReadonlyMap<Month, MonthLock>;
  onLeave: () => void;
}): ReactElement => {
  const [state, dispatch] = useReducer(importReducer, INITIAL_IMPORT);
  const [confirming, setConfirming] = useState(false);
  const title = useRef<HTMLHeadingElement | null>(null);
  const readToken = useRef(0);
  const shownStep = useRef(state.step.kind);
  const digits = minorDigits(household.currency);
  const partner = partnerOf(household);
  const records = state.file?.kind === "ready" ? state.file.records : null;

  useEffect(() => {
    if (shownStep.current === state.step.kind) return;
    shownStep.current = state.step.kind;
    title.current?.focus();
  }, [state.step.kind]);

  const askToLeave = (): void => {
    if (state.file === null) onLeave();
    else setConfirming(true);
  };

  const onFile = (file: File): void => {
    const problem = checkFileSize(file.size);
    if (problem !== null) {
      dispatch({ kind: "file_rejected", name: file.name, size: file.size, problem });
      return;
    }
    readToken.current += 1;
    const token = readToken.current;
    dispatch({ kind: "file_reading", name: file.name, size: file.size, token });
    file.arrayBuffer().then(
      (buffer) =>
        dispatch({ kind: "file_read", token, result: readStatement(new Uint8Array(buffer)) }),
      () =>
        dispatch({
          kind: "file_read",
          token,
          result: { kind: "err", error: { kind: "unreadable" } },
        }),
    );
  };

  const step = state.step;
  const mapping = state.mapping;
  const statementOf =
    state.owner === household.me ? "your statement" : `${partner.name}'s statement`;

  const header = ((): ReactElement => {
    const common = { titleRef: title, onCancel: askToLeave, backLabel: "Previous step" };
    if (step.kind === "choose") {
      return (
        <ImportStepHeader
          {...common}
          step={1}
          title="Import a statement"
          subtitle="Step 1 of 3"
          backLabel="Back to expenses"
          onBack={askToLeave}
          onCancel={null}
        />
      );
    }
    if (step.kind === "columns") {
      return (
        <ImportStepHeader
          {...common}
          step={2}
          title="Match the columns"
          subtitle="Step 2 of 3 · new layout"
          onBack={() => dispatch({ kind: "back" })}
        />
      );
    }
    return (
      <ImportStepHeader
        {...common}
        step={3}
        title="Pick shared expenses"
        subtitle={
          state.remembered ? (
            <>
              Step 3 of 3 · columns remembered ·{" "}
              <button
                type="button"
                onClick={() => dispatch({ kind: "change_columns" })}
                className="inline-flex min-h-11 items-center font-medium text-slate-900 underline decoration-slate-400 underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                Change columns
              </button>
            </>
          ) : (
            `Step 3 of 3 · ${statementOf}`
          )
        }
        onBack={() => dispatch({ kind: "back" })}
      />
    );
  })();

  const body = ((): ReactElement => {
    if (step.kind === "choose") {
      return (
        <ChooseStep
          household={household}
          state={state}
          dispatch={dispatch}
          onFile={onFile}
          onContinue={() => {
            if (records === null) return;
            dispatch({ kind: "start", saved: findSavedLayout(localStorage, records), digits });
          }}
        />
      );
    }
    if (records === null || mapping === null) return <StatementSkeleton />;
    if (step.kind === "columns") {
      return (
        <ColumnsStep
          records={records}
          mapping={mapping}
          currency={household.currency}
          digits={digits}
          onMapping={(next) => dispatch({ kind: "mapping", mapping: next })}
          onDone={() => {
            saveLayout(localStorage, records, mapping);
            dispatch({ kind: "columns_done" });
          }}
        />
      );
    }
    if (state.owner === null) return <StatementSkeleton />;
    return (
      <PickStep
        household={household}
        currentMonth={currentMonth}
        owner={state.owner}
        defaultSplit={state.split}
        records={records}
        mapping={mapping}
        digits={digits}
        debits={step.debits}
        picks={step.picks}
        locks={locks}
        dispatch={dispatch}
      />
    );
  })();

  return (
    <FocusFrame>
      {header}
      {body}
      <ConfirmDrawer
        open={confirming}
        title="Stop importing?"
        description="Nothing has been imported. The file is closed and nothing was sent."
        confirmLabel="Stop importing"
        onConfirm={() => {
          setConfirming(false);
          onLeave();
        }}
        onClose={() => setConfirming(false)}
      />
    </FocusFrame>
  );
};
