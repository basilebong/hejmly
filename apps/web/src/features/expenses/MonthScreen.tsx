import {
  defaultExpenseDay,
  type Expense,
  InputMonthSchema,
  loadProblem,
  type Month,
  type MonthDetail,
  monthNamer,
  monthSettleability,
  monthUnsettleability,
  notSettleableMessage,
  settleUpNotes,
  type UnsettleableReason,
} from "@hejmly/app-expenses/shared";
import {
  ArchivedMonthView,
  ExpenseRow,
  ExpenseSection,
  Fab,
  MonthDock,
  type MonthDockAction,
  MonthHeader,
  type MonthHeaderStatus,
  MonthSkeleton,
  monthName,
  SalaryCard,
} from "@hejmly/app-expenses/ui";
import { ArrowLeftIcon, ReceiptIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import * as v from "valibot";

import { AppFrame } from "@/components/AppFrame";
import { cn } from "@/lib/cn";
import { ExpensesApiError } from "@/lib/expenses-api";
import { monthQuery } from "./cache.ts";
import {
  ExpenseDrawer,
  type ExpenseTarget,
  SalaryDrawer,
  SettleMonthDrawer,
  UndoSettlementDrawer,
} from "./drawers.tsx";
import { useExpensesCacheEnv } from "./env.ts";
import { EXPENSES_KEY } from "./keys.ts";
import { useToday } from "./use-today.ts";

const BackLink = (): ReactElement => (
  <Link
    to="/expenses"
    aria-label="Back to expenses"
    className="grid size-11 place-items-center rounded-full text-slate-600 transition outline-none focus-visible:ring-2 focus-visible:ring-slate-900 active:bg-slate-100"
  >
    <ArrowLeftIcon size={18} weight="bold" />
  </Link>
);

const Problem = ({
  title,
  hint,
  onRetry,
}: {
  title: string;
  hint: string;
  onRetry: (() => void) | null;
}): ReactElement => (
  <AppFrame destination="expenses">
    <div className="flex h-12 shrink-0 items-center bg-white px-2 pt-[env(safe-area-inset-top)]">
      <BackLink />
    </div>
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
      <WarningCircleIcon size={40} weight="fill" className="text-slate-300" aria-hidden="true" />
      <div role="alert">
        <p className="text-base font-medium text-slate-900">{title}</p>
        <p className="mt-1 text-sm text-slate-500">{hint}</p>
      </div>
      {onRetry !== null && (
        <button
          type="button"
          onClick={onRetry}
          className="flex min-h-11 items-center justify-center rounded-2xl bg-slate-900 px-6 text-base font-medium text-white transition active:scale-[0.98] motion-reduce:active:scale-100"
        >
          Try again
        </button>
      )}
    </div>
  </AppFrame>
);

export const MonthScreen = ({ month }: { month: string }): ReactElement => {
  const parsed = v.safeParse(InputMonthSchema, month);
  if (!parsed.success) {
    return (
      <Problem title="Month not found" hint="That isn't a month Hejmly knows." onRetry={null} />
    );
  }
  return <MonthDetailScreen month={parsed.output} />;
};

type Open =
  | { kind: "none" }
  | { kind: "expense"; target: ExpenseTarget }
  | { kind: "salary" }
  | { kind: "settle" }
  | { kind: "undo" };

const settleBlocked = (data: MonthDetail | undefined): UnsettleableReason | null => {
  if (data === undefined) return null;
  const settleability = monthSettleability(data.summary, data.currentMonth);
  return settleability.kind === "settleable" ? null : settleability.kind;
};

const MonthDetailScreen = ({ month }: { month: Month }): ReactElement => {
  const env = useExpensesCacheEnv();
  const today = useToday();
  const detail = useQuery(monthQuery(env, month));
  const saving = useIsMutating({ mutationKey: EXPENSES_KEY }) > 0;
  const [open, setOpen] = useState<Open>({ kind: "none" });
  const opener = useRef<HTMLElement | null>(null);
  const fab = useRef<HTMLButtonElement | null>(null);
  const dock = useRef<HTMLDivElement | null>(null);

  const openFrom = (trigger: HTMLElement | null, next: Open): void => {
    opener.current = trigger;
    setOpen(next);
  };
  const close = (): void => setOpen({ kind: "none" });
  const restoreFocus = (): void => {
    if (opener.current?.isConnected) opener.current.focus();
    else (fab.current ?? dock.current?.querySelector("button"))?.focus();
  };
  const moveOpenerToNeighbour = (): void => {
    const item = opener.current?.closest("li");
    const neighbour = item?.nextElementSibling ?? item?.previousElementSibling;
    const button = neighbour?.querySelector("button");
    opener.current = button ?? null;
  };
  const trigger = (): HTMLElement | null =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const blocked = settleBlocked(detail.data);
  const currentMonth = detail.data?.currentMonth;

  useEffect(() => {
    if (open.kind !== "settle" || blocked === null || currentMonth === undefined) return;
    setOpen({ kind: "none" });
    toast.info(notSettleableMessage(month, blocked, monthNamer(currentMonth, monthName)));
  }, [open.kind, blocked, month, currentMonth]);

  if (detail.isPending) {
    return (
      <AppFrame destination="expenses">
        <MonthSkeleton />
      </AppFrame>
    );
  }
  if (detail.data === undefined) {
    const problem = loadProblem(
      detail.error instanceof ExpensesApiError ? detail.error.kind : null,
    );
    return (
      <Problem
        title={problem.retry ? "Couldn't load this month" : problem.title}
        hint={problem.hint}
        onRetry={problem.retry ? () => void detail.refetch() : null}
      />
    );
  }

  const data = detail.data;
  const status = data.summary.status;
  if (status.kind === "archived") {
    return (
      <AppFrame destination="expenses">
        <ArchivedMonthView month={month} status={status} household={data} backLink={<BackLink />} />
      </AppFrame>
    );
  }

  const nameOf = monthNamer(data.currentMonth, monthName);
  const name = nameOf(month);
  const settleability = monthSettleability(data.summary, data.currentMonth);
  const locked = status.kind === "settled";
  const undoable =
    status.kind === "settled" && monthUnsettleability(status, new Date()).kind === "unsettleable";
  const headerState: MonthHeaderStatus =
    status.kind === "settled"
      ? { kind: "settled", status, undoable }
      : {
          kind: "open",
          note:
            settleability.kind === "waiting"
              ? (settleUpNotes({ notEnded: [], waiting: [month] }, nameOf)[0] ?? null)
              : null,
        };
  const addExpense = (target: HTMLElement): void =>
    openFrom(target, {
      kind: "expense",
      target: { kind: "add", date: defaultExpenseDay(month, today) },
    });
  const dockAction: MonthDockAction | null =
    status.kind === "settled"
      ? undoable
        ? { kind: "undo", onUndo: () => openFrom(trigger(), { kind: "undo" }) }
        : null
      : settleability.kind === "settleable"
        ? {
            kind: "settle",
            label: `Settle ${name}`,
            onSettle: () => {
              void detail.refetch();
              openFrom(trigger(), { kind: "settle" });
            },
            onAdd: (e) => addExpense(e.currentTarget),
          }
        : null;

  const bySplit = (split: Expense["split"]) => data.expenses.filter((e) => e.split === split);
  const sections = (["equal", "income"] as const)
    .map((split) => ({ split, rows: bySplit(split) }))
    .filter((s) => s.rows.length > 0);

  return (
    <AppFrame destination="expenses">
      <MonthHeader detail={data} backLink={<BackLink />} state={headerState} />
      <div
        className={cn("flex-1 overflow-y-auto", dockAction === null && !locked ? "pb-24" : "pb-4")}
      >
        {(!locked || data.salaries.length > 0 || data.summary.incomeTotal > 0) && (
          <SalaryCard
            detail={data}
            onEdit={locked ? null : (e) => openFrom(e.currentTarget, { kind: "salary" })}
          />
        )}
        {sections.length === 0 ? (
          <div className="px-10 pt-12 text-center">
            <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-slate-100">
              <ReceiptIcon
                size={34}
                weight="duotone"
                className="text-slate-400"
                aria-hidden="true"
              />
            </div>
            <p className="text-lg font-semibold text-slate-900">Nothing in {name}</p>
            {!locked && <p className="mt-1 text-sm text-slate-500">Tap + to add an expense.</p>}
          </div>
        ) : (
          sections.map(({ split, rows }) => (
            <ExpenseSection key={split} split={split} detail={data}>
              {rows.map((expense) => (
                <li key={expense.id}>
                  <ExpenseRow
                    expense={expense}
                    household={data}
                    detail={data}
                    onOpen={
                      locked
                        ? null
                        : (e, opened) =>
                            openFrom(opened, {
                              kind: "expense",
                              target: { kind: "edit", expense: e },
                            })
                    }
                  />
                </li>
              ))}
            </ExpenseSection>
          ))
        )}
      </div>
      {dockAction !== null ? (
        <div ref={dock}>
          <MonthDock action={dockAction} addRef={fab} />
        </div>
      ) : (
        !locked && (
          <Fab ref={fab} label="Add expense" onClick={(e) => addExpense(e.currentTarget)} />
        )
      )}

      <ExpenseDrawer
        env={env}
        household={data}
        currentMonth={data.currentMonth}
        target={open.kind === "expense" ? open.target : null}
        onClose={close}
        onClosed={restoreFocus}
        onDeleted={moveOpenerToNeighbour}
      />
      <SalaryDrawer
        env={env}
        household={data}
        currentMonth={data.currentMonth}
        month={open.kind === "salary" ? month : null}
        onClose={close}
        onClosed={restoreFocus}
      />
      <SettleMonthDrawer
        env={env}
        household={data}
        currentMonth={data.currentMonth}
        month={month}
        balance={
          open.kind === "settle" && settleability.kind === "settleable"
            ? settleability.balance
            : null
        }
        freshness={
          detail.isFetching || saving ? "checking" : detail.isRefetchError ? "unchecked" : "fresh"
        }
        onCheckAgain={() => void detail.refetch()}
        onClose={close}
        onClosed={restoreFocus}
      />
      <UndoSettlementDrawer
        env={env}
        currentMonth={data.currentMonth}
        month={month}
        open={open.kind === "undo"}
        onClose={close}
        onClosed={restoreFocus}
      />
    </AppFrame>
  );
};
