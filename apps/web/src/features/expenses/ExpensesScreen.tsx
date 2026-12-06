import {
  loadProblem,
  type Month,
  monthEntries,
  monthOf,
  partnerOf,
  salaryNudge,
  settleUpState,
} from "@hejmly/app-expenses/shared";
import {
  ArchivedRowContent,
  archivedRowLabel,
  BalanceCard,
  type DockSettle,
  dockPrimaryClass,
  EmptyExpenses,
  ExpensesDock,
  ExpensesSkeleton,
  ExpensesTopBar,
  MonthRowContent,
  MonthsHeading,
  monthRowClass,
  monthRowLabel,
  settleUpReason,
} from "@hejmly/app-expenses/ui";
import { FileCsvIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactElement, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { AppFrame } from "@/components/AppFrame";
import { ConfirmDrawer } from "@/components/ConfirmDrawer";
import { ExpensesApiError } from "@/lib/expenses-api";
import { overviewQuery } from "./cache.ts";
import { ExpenseDrawer, type ExpenseTarget, SalaryDrawer, SettleUpDrawer } from "./drawers.tsx";
import { useExpensesCacheEnv } from "./env.ts";
import { clearSavedLayouts } from "./import/layouts.ts";
import { EXPENSES_KEY } from "./keys.ts";
import { useToday } from "./use-today.ts";

type Open =
  | { kind: "none" }
  | { kind: "expense"; target: ExpenseTarget }
  | { kind: "salary"; month: Month }
  | { kind: "settle" }
  | { kind: "forget" };

const ImportLink = ({ label }: { label: string }): ReactElement => (
  <Link to="/expenses/import" className={dockPrimaryClass}>
    <FileCsvIcon size={20} aria-hidden="true" />
    {label}
  </Link>
);

export const ExpensesScreen = (): ReactElement => {
  const env = useExpensesCacheEnv();
  const today = useToday();
  const overview = useQuery(overviewQuery(env));
  const saving = useIsMutating({ mutationKey: EXPENSES_KEY }) > 0;
  const [open, setOpen] = useState<Open>({ kind: "none" });
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const nudgeId = useId();
  const settleReasonId = useId();

  const openFrom = (next: Open): void => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(next);
  };
  const close = (): void => setOpen({ kind: "none" });
  const restoreFocus = (): void => {
    if (opener.current?.isConnected) opener.current.focus();
    else heading.current?.focus();
  };

  if (overview.isPending) {
    return (
      <AppFrame destination="expenses">
        <ExpensesSkeleton />
        <ExpensesDock
          settle={{ kind: "hidden" }}
          importAction={<ImportLink label="Import" />}
          onSettleUp={() => {}}
          onAdd={() => openFrom({ kind: "expense", target: { kind: "add", date: today } })}
        />
      </AppFrame>
    );
  }

  if (overview.data === undefined) {
    const problem = loadProblem(
      overview.error instanceof ExpensesApiError ? overview.error.kind : null,
    );
    return (
      <AppFrame destination="expenses">
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          <WarningCircleIcon
            size={40}
            weight="fill"
            className="text-slate-300"
            aria-hidden="true"
          />
          <div role="alert">
            <p className="text-base font-medium text-slate-900">{problem.title}</p>
            <p className="mt-1 text-sm text-slate-500">{problem.hint}</p>
          </div>
          {problem.retry && (
            <button
              type="button"
              onClick={() => void overview.refetch()}
              className="flex min-h-11 items-center justify-center rounded-2xl bg-slate-900 px-6 text-base font-medium text-white transition active:scale-[0.98] motion-reduce:active:scale-100"
            >
              Try again
            </button>
          )}
        </div>
      </AppFrame>
    );
  }

  const data = overview.data;
  const { ledger } = data;
  const nudge = salaryNudge(ledger, data);
  const settle = settleUpState(ledger, monthOf(today));
  const empty = ledger.months.length === 0 && ledger.archived.length === 0;
  const currentYear = today.slice(0, 4);
  const entries = monthEntries(ledger);
  const blockedReasonShown = settle.notEnded.length + settle.waiting.length > 0;
  const dockSettle: DockSettle = empty
    ? { kind: "hidden" }
    : settle.kind === "ready"
      ? {
          kind: "ready",
          waiting: settle.waiting.length > 0,
          describedBy: nudge.kind === "none" ? null : nudgeId,
        }
      : { kind: "blocked", describedBy: blockedReasonShown ? settleReasonId : null };

  return (
    <AppFrame destination="expenses">
      <ExpensesTopBar
        partnerName={partnerOf(data).name}
        onForgetLayouts={() => openFrom({ kind: "forget" })}
      />
      {empty ? (
        <EmptyExpenses />
      ) : (
        <div className="flex-1 overflow-y-auto pb-4">
          <BalanceCard
            household={data}
            ledger={ledger}
            settle={settle}
            nudge={nudge}
            nudgeId={nudgeId}
            settleReasonId={settleReasonId}
            headingRef={heading}
            onAddSalary={(month) => openFrom({ kind: "salary", month })}
          />
          {entries.length > 0 && (
            <>
              <MonthsHeading />
              <ul className="divide-y divide-slate-100 border-y border-slate-100 bg-white">
                {entries.map((entry) => (
                  <li key={entry.month}>
                    <Link
                      to="/expenses/$month"
                      params={{ month: entry.month }}
                      aria-label={
                        entry.kind === "month"
                          ? monthRowLabel(entry.summary, data)
                          : archivedRowLabel(entry.archived, data)
                      }
                      className={monthRowClass}
                    >
                      {entry.kind === "month" ? (
                        <MonthRowContent
                          summary={entry.summary}
                          household={data}
                          currentYear={currentYear}
                        />
                      ) : (
                        <ArchivedRowContent
                          archived={entry.archived}
                          household={data}
                          currentYear={currentYear}
                        />
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <ExpensesDock
        settle={dockSettle}
        importAction={<ImportLink label={empty ? "Import statement" : "Import"} />}
        onSettleUp={() => {
          if (settle.kind === "nothing") {
            toast.info(settleUpReason(settle));
            return;
          }
          void overview.refetch();
          openFrom({ kind: "settle" });
        }}
        onAdd={() => openFrom({ kind: "expense", target: { kind: "add", date: today } })}
      />

      <ExpenseDrawer
        env={env}
        household={data}
        target={open.kind === "expense" ? open.target : null}
        onClose={close}
        onClosed={restoreFocus}
      />
      <SalaryDrawer
        env={env}
        household={data}
        month={open.kind === "salary" ? open.month : null}
        onClose={close}
        onClosed={restoreFocus}
      />
      <SettleUpDrawer
        env={env}
        overview={data}
        open={open.kind === "settle"}
        onCheckAgain={() => void overview.refetch()}
        balance={
          overview.isFetching || saving
            ? "checking"
            : overview.isRefetchError
              ? "unchecked"
              : "fresh"
        }
        onClose={close}
        onClosed={restoreFocus}
      />
      <ConfirmDrawer
        open={open.kind === "forget"}
        title="Forget saved column layouts?"
        description="The next import from each bank asks you to match its columns again. Nothing else changes."
        confirmLabel="Forget layouts"
        onConfirm={() => {
          clearSavedLayouts(window.localStorage);
          toast.success("Saved column layouts forgotten");
          close();
        }}
        onClose={close}
        onClosed={restoreFocus}
      />
    </AppFrame>
  );
};
