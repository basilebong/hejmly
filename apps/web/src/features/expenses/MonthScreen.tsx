import {
  defaultExpenseDay,
  type Expense,
  InputMonthSchema,
  loadProblem,
  type Month,
} from "@hejmly/app-expenses/shared";
import {
  ExpenseRow,
  ExpenseSection,
  Fab,
  MonthHeader,
  MonthSkeleton,
  monthName,
  SalaryCard,
} from "@hejmly/app-expenses/ui";
import { ArrowLeftIcon, ReceiptIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import * as v from "valibot";

import { BottomNav } from "@/components/BottomNav";
import { ExpensesApiError } from "@/lib/expenses-api";
import { monthQuery } from "./cache.ts";
import { ExpenseDrawer, type ExpenseTarget, SalaryDrawer } from "./drawers.tsx";
import { useExpensesCacheEnv } from "./env.ts";
import { useToday } from "./use-today.ts";

const Shell = ({ children }: { children: ReactNode }): ReactElement => (
  <main className="flex h-dvh flex-col overflow-hidden bg-slate-50">
    {children}
    <BottomNav active="apps" />
  </main>
);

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
  <Shell>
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
  </Shell>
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

type Open = { kind: "none" } | { kind: "expense"; target: ExpenseTarget } | { kind: "salary" };

const MonthDetailScreen = ({ month }: { month: Month }): ReactElement => {
  const env = useExpensesCacheEnv();
  const today = useToday();
  const detail = useQuery(monthQuery(env, month));
  const [open, setOpen] = useState<Open>({ kind: "none" });
  const opener = useRef<HTMLElement | null>(null);
  const fab = useRef<HTMLButtonElement | null>(null);

  const openFrom = (trigger: HTMLElement | null, next: Open): void => {
    opener.current = trigger;
    setOpen(next);
  };
  const close = (): void => setOpen({ kind: "none" });
  const restoreFocus = (): void => {
    if (opener.current?.isConnected) opener.current.focus();
    else fab.current?.focus();
  };
  const moveOpenerToNeighbour = (): void => {
    const item = opener.current?.closest("li");
    const neighbour = item?.nextElementSibling ?? item?.previousElementSibling;
    const button = neighbour?.querySelector("button");
    opener.current = button ?? null;
  };

  if (detail.isPending) {
    return (
      <Shell>
        <MonthSkeleton />
      </Shell>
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
  const bySplit = (split: Expense["split"]) => data.expenses.filter((e) => e.split === split);
  const sections = (["equal", "income"] as const)
    .map((split) => ({ split, rows: bySplit(split) }))
    .filter((s) => s.rows.length > 0);

  return (
    <Shell>
      <MonthHeader detail={data} backLink={<BackLink />} />
      <div className="flex-1 overflow-y-auto pb-24">
        <SalaryCard detail={data} onEdit={(e) => openFrom(e.currentTarget, { kind: "salary" })} />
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
            <p className="text-lg font-semibold text-slate-900">
              Nothing in {monthName(month, false)}
            </p>
            <p className="mt-1 text-sm text-slate-500">Tap + to add an expense.</p>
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
                    onOpen={(e, trigger) =>
                      openFrom(trigger, { kind: "expense", target: { kind: "edit", expense: e } })
                    }
                  />
                </li>
              ))}
            </ExpenseSection>
          ))
        )}
      </div>
      <Fab
        ref={fab}
        label="Add expense"
        onClick={(e) =>
          openFrom(e.currentTarget, {
            kind: "expense",
            target: { kind: "add", date: defaultExpenseDay(month, today) },
          })
        }
      />

      <ExpenseDrawer
        env={env}
        household={data}
        target={open.kind === "expense" ? open.target : null}
        onClose={close}
        onClosed={restoreFocus}
        onDeleted={moveOpenerToNeighbour}
      />
      <SalaryDrawer
        env={env}
        household={data}
        month={open.kind === "salary" ? month : null}
        onClose={close}
        onClosed={restoreFocus}
      />
    </Shell>
  );
};
