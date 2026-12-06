import type { UserId } from "@hejmly/core/shared";
import { HourglassMediumIcon, PencilSimpleIcon, PlusIcon } from "@phosphor-icons/react";
import * as Progress from "@radix-ui/react-progress";
import type { MouseEvent, ReactElement, ReactNode, Ref } from "react";
import {
  type Expense,
  type Household,
  isPendingExpenseId,
  type MonthDetail,
  meOf,
  partnerOf,
  ratioPercent,
  type Salary,
  type Split,
  shareLine,
  waitingLabel,
} from "../shared/index.ts";
import { Avatar } from "./Avatar.tsx";
import { cardClass, iconButtonClass, sectionLabelClass } from "./classes.ts";
import { cn } from "./cn.ts";
import { paletteFor } from "./colors.ts";
import { money, monthName, plainAmount, shortDay } from "./format.ts";
import { WaitingBadge } from "./Home.tsx";

export const MonthHeader = ({
  detail,
  backLink,
}: {
  detail: MonthDetail;
  backLink: ReactNode;
}): ReactElement => {
  const { summary } = detail;
  const waiting = summary.waitingTotal > 0 ? waitingLabel(summary.weights, detail) : null;
  const partner = partnerOf(detail).name;
  const net =
    summary.balance.kind === "even"
      ? "Even"
      : summary.balance.from === detail.me
        ? `You owe ${partner} ${money(summary.balance.amount, detail.currency)}`
        : `${partner} owes you ${money(summary.balance.amount, detail.currency)}`;
  const count = detail.expenses.length;
  return (
    <header className="shrink-0 bg-white pt-[env(safe-area-inset-top)] pb-3">
      <div className="flex h-12 items-center justify-between px-2">
        {backLink}
        <span className="size-11" aria-hidden="true" />
      </div>
      <div className="px-5">
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-slate-900">
          {monthName(summary.month)}
        </h1>
        <p className="mt-1 text-sm text-slate-500 tabular-nums">
          {count === 1 ? "1 expense" : `${count} expenses`} ·{" "}
          {money(summary.total, detail.currency)}
        </p>
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5">
          <span className="text-sm text-slate-600">Month net</span>
          {waiting === null ? (
            <span className="text-sm font-semibold text-slate-900 tabular-nums">{net}</span>
          ) : (
            <WaitingBadge label={waiting} />
          )}
        </div>
      </div>
    </header>
  );
};

export const RatioBar = ({
  mine,
  myId,
  partnerId,
  decorative = false,
}: {
  mine: number;
  myId: UserId;
  partnerId: UserId;
  decorative?: boolean;
}): ReactElement => (
  <Progress.Root
    value={mine}
    max={100}
    getValueLabel={(value) => `Your share of the split: ${value}%`}
    aria-hidden={decorative ? true : undefined}
    className="relative flex h-2 w-full overflow-hidden rounded-full"
    style={{ background: paletteFor(partnerId).fg }}
  >
    <Progress.Indicator
      className="h-full border-r-2 border-white"
      style={{ width: `${mine}%`, background: paletteFor(myId).fg }}
    />
  </Progress.Root>
);

const salaryOf = (salaries: readonly Salary[], id: UserId): Salary | undefined =>
  salaries.find((s) => s.userId === id);

export const SalaryCard = ({
  detail,
  onEdit,
}: {
  detail: MonthDetail;
  onEdit: (event: MouseEvent<HTMLButtonElement>) => void;
}): ReactElement => {
  const me = meOf(detail);
  const partner = partnerOf(detail);
  const mine = salaryOf(detail.salaries, me.id);
  const theirs = salaryOf(detail.salaries, partner.id);
  const ratio = ratioPercent(detail.summary.weights, detail);
  const name = monthName(detail.summary.month, false);
  return (
    <section aria-label={`${name} salaries`} className={cn(cardClass, "px-4 pt-3.5 pb-4")}>
      <div className="flex items-baseline justify-between">
        <h2 className={sectionLabelClass}>{name} salaries</h2>
        {ratio !== null && (
          <span className="text-[13px] text-slate-500 tabular-nums">
            Split {ratio.mine} / {ratio.theirs}
          </span>
        )}
      </div>
      <ul className="mt-1.5 divide-y divide-slate-100">
        <li className="flex min-h-12 items-center gap-3">
          <Avatar person={me} size={32} decorative />
          <span className="flex-1 text-[15px] text-slate-900">You</span>
          {mine === undefined ? (
            <button
              type="button"
              onClick={onEdit}
              aria-haspopup="dialog"
              aria-label={`Add your ${name} salary`}
              className="min-h-11 rounded-xl bg-slate-900 px-4 text-[15px] font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
            >
              Add
            </button>
          ) : (
            <>
              <span className="text-[15px] font-medium text-slate-900 tabular-nums">
                {money(mine.amount, detail.currency)}
              </span>
              <button
                type="button"
                onClick={onEdit}
                aria-haspopup="dialog"
                aria-label={`Edit your ${name} salary`}
                className={cn(iconButtonClass, "-mr-2.5")}
              >
                <PencilSimpleIcon size={18} />
              </button>
            </>
          )}
        </li>
        <li className="flex min-h-12 items-center gap-3">
          <Avatar person={partner} size={32} decorative />
          <span className="flex-1 text-[15px] text-slate-900">{partner.name}</span>
          {theirs === undefined ? (
            <span className="flex items-center gap-1.5 text-[15px] text-slate-500">
              Not added yet
              <HourglassMediumIcon size={16} className="text-amber-700" aria-hidden="true" />
            </span>
          ) : (
            <span className="text-[15px] font-medium text-slate-900 tabular-nums">
              {money(theirs.amount, detail.currency)}
            </span>
          )}
          <span className="-mr-2.5 size-11" aria-hidden="true" />
        </li>
      </ul>
      {ratio === null ? (
        <p className="mt-2 text-[13px] text-amber-800">
          By-salary costs are split once both salaries are in.
        </p>
      ) : (
        <div className="mt-2">
          <RatioBar mine={ratio.mine} myId={me.id} partnerId={partner.id} />
          <div className="mt-1.5 flex justify-between text-xs text-slate-600 tabular-nums">
            <span>You {ratio.mine}%</span>
            <span>
              {partner.name} {ratio.theirs}%
            </span>
          </div>
        </div>
      )}
    </section>
  );
};

export const ExpenseRow = ({
  expense,
  household,
  detail,
  onOpen,
}: {
  expense: Expense;
  household: Household;
  detail: MonthDetail;
  onOpen: (expense: Expense, trigger: HTMLButtonElement) => void;
}): ReactElement => {
  const payer = household.partners.find((p) => p.id === expense.paidBy);
  const pending = isPendingExpenseId(expense.id);
  const share = shareLine(
    { ...expense, month: detail.summary.month },
    detail.summary.weights,
    household,
    (n) => plainAmount(n, household.currency),
  );
  return (
    <button
      type="button"
      data-expense-id={expense.id}
      aria-haspopup="dialog"
      disabled={pending}
      onClick={(e) => onOpen(expense, e.currentTarget)}
      className="flex min-h-16 w-full items-center gap-3 px-5 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-inset active:bg-slate-50"
    >
      {payer === undefined ? (
        <span className="size-8 shrink-0 rounded-full bg-slate-100" aria-hidden="true" />
      ) : (
        <Avatar
          person={payer}
          size={32}
          label={payer.id === household.me ? "Paid by you" : `Paid by ${payer.name}`}
        />
      )}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-base leading-snug font-medium text-slate-900",
            pending && "text-slate-500 italic",
          )}
        >
          {expense.description}
        </span>
        <span className="mt-0.5 block truncate text-[13px] text-slate-500 tabular-nums">
          {shortDay(expense.date)} · {pending ? "Saving" : share}
        </span>
      </span>
      <span className="shrink-0 self-start pt-0.5 text-base font-medium text-slate-900 tabular-nums">
        {plainAmount(expense.amount, household.currency)}
      </span>
    </button>
  );
};

export const ExpenseSection = ({
  split,
  detail,
  children,
}: {
  split: Split;
  detail: MonthDetail;
  children: ReactNode;
}): ReactElement => {
  const ratio = ratioPercent(detail.summary.weights, detail);
  const total = split === "equal" ? detail.summary.equalTotal : detail.summary.incomeTotal;
  const sub =
    split === "equal"
      ? " · each pays half"
      : ratio === null
        ? " · waiting for salaries"
        : ` · ${ratio.mine} / ${ratio.theirs}`;
  return (
    <section aria-label={split === "equal" ? "50/50" : "By salary"}>
      <div className="flex items-baseline justify-between px-5 pt-5 pb-2">
        <h2 className={sectionLabelClass}>
          {split === "equal" ? "50/50" : "By salary"}
          <span className="font-normal tracking-normal text-slate-500 normal-case">{sub}</span>
        </h2>
        <span className="text-[13px] text-slate-500 tabular-nums">
          {money(total, detail.currency)}
        </span>
      </div>
      <ul className="divide-y divide-slate-100 border-y border-slate-100 bg-white">{children}</ul>
    </section>
  );
};

export const Fab = ({
  onClick,
  label,
  ref,
}: {
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  label: string;
  ref?: Ref<HTMLButtonElement>;
}): ReactElement => (
  <button
    ref={ref}
    type="button"
    onClick={onClick}
    aria-label={label}
    aria-haspopup="dialog"
    className="fixed right-4 bottom-[calc(env(safe-area-inset-bottom)+6rem)] flex size-14 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg shadow-slate-900/25 transition outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-95"
  >
    <PlusIcon size={22} weight="bold" />
  </button>
);

const Pulse = ({ className }: { className: string }): ReactElement => (
  <div className={cn("animate-pulse rounded bg-slate-100", className)} />
);

export const ExpensesSkeleton = (): ReactElement => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading expenses"
    className="flex-1 overflow-hidden"
  >
    <div className="bg-white px-5 pt-[max(env(safe-area-inset-top),0.5rem)] pb-3">
      <Pulse className="h-7 w-32" />
      <Pulse className="mt-2 h-4 w-40" />
    </div>
    <div className={cn(cardClass, "px-5 py-4")}>
      <Pulse className="h-4 w-28" />
      <Pulse className="mt-3 h-8 w-44" />
      <Pulse className="mt-3 h-3 w-48" />
    </div>
    <div className="mt-8 divide-y divide-slate-100 border-y border-slate-100 bg-white">
      {["a", "b", "c", "d"].map((k) => (
        <div key={k} className="flex min-h-[76px] flex-col justify-center gap-2 px-5">
          <Pulse className="h-4 w-36" />
          <Pulse className="h-3 w-52" />
        </div>
      ))}
    </div>
  </div>
);

export const MonthSkeleton = (): ReactElement => (
  <div role="status" aria-busy="true" aria-label="Loading month" className="flex-1 overflow-hidden">
    <div className="bg-white px-5 pt-[calc(env(safe-area-inset-top)+3.5rem)] pb-3">
      <Pulse className="h-6 w-40" />
      <Pulse className="mt-2 h-4 w-48" />
      <Pulse className="mt-3 h-10 w-full rounded-xl" />
    </div>
    <div className={cn(cardClass, "h-32 animate-pulse bg-slate-100")} />
    <div className="mt-6 divide-y divide-slate-100 border-y border-slate-100 bg-white">
      {["a", "b", "c", "d", "e"].map((k) => (
        <div key={k} className="flex min-h-16 items-center gap-3 px-5">
          <Pulse className="size-8 rounded-full" />
          <div className="flex-1 space-y-2">
            <Pulse className="h-4 w-40" />
            <Pulse className="h-3 w-28" />
          </div>
          <Pulse className="h-4 w-14" />
        </div>
      ))}
    </div>
  </div>
);
