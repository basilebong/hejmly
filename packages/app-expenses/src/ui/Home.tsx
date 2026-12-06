import {
  ArrowsLeftRightIcon,
  CaretRightIcon,
  CheckCircleIcon,
  DotsThreeIcon,
  FileXIcon,
  HourglassMediumIcon,
  PlusIcon,
  ReceiptIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { type ReactElement, type ReactNode, type Ref, useId } from "react";
import {
  balanceHeadline,
  type Household,
  type Ledger,
  type Month,
  type MonthSummary,
  partnerOf,
  ratioPercent,
  type SalaryNudge,
  type Transfer,
  waitingLabel,
} from "../shared/index.ts";
import { Avatar } from "./Avatar.tsx";
import { cardClass, iconButtonClass, sectionLabelClass } from "./classes.ts";
import { cn } from "./cn.ts";
import { longDay, money, moneyParts, monthName, plainAmount, shortDay } from "./format.ts";

const menuItemClass =
  "flex min-h-11 w-full cursor-default select-none items-center gap-3 px-3.5 py-2.5 text-[14px] font-medium outline-none data-[highlighted]:bg-slate-50";

const menuContentClass =
  "z-50 w-[240px] overflow-hidden rounded-2xl border border-slate-200/80 bg-white py-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.18),0_2px_6px_rgba(15,23,42,0.06)]";

export const ExpensesTopBar = ({
  partnerName,
  onShowHistory,
  onForgetLayouts,
}: {
  partnerName: string | null;
  onShowHistory: () => void;
  onForgetLayouts: () => void;
}): ReactElement => (
  <header className="flex shrink-0 items-start justify-between bg-white px-5 pt-[max(env(safe-area-inset-top),0.5rem)] pb-3">
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Expenses</h1>
      <p className="mt-0.5 text-sm text-slate-500">
        {partnerName === null ? "Shared expenses" : `Shared with ${partnerName}`}
      </p>
    </div>
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="More expense options"
          className={cn(iconButtonClass, "-mr-2.5")}
        >
          <DotsThreeIcon size={24} weight="bold" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass}>
          <DropdownMenu.Item onSelect={onShowHistory} className={menuItemClass}>
            <ArrowsLeftRightIcon size={20} className="text-slate-600" />
            Settle-up history
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onForgetLayouts} className={menuItemClass}>
            <FileXIcon size={20} className="text-slate-600" />
            Forget saved column layouts
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  </header>
);

export const MoneyHero = ({
  amount,
  currency,
  size = "lg",
}: {
  amount: number;
  currency: string;
  size?: "lg" | "md";
}): ReactElement => {
  const { unit, value } = moneyParts(amount, currency);
  return (
    <p
      className={cn(
        "leading-none font-semibold tracking-tight text-slate-900 tabular-nums",
        size === "lg" ? "text-[34px]" : "text-[30px]",
      )}
    >
      <span
        className={cn("mr-1.5 font-medium text-slate-500", size === "lg" ? "text-lg" : "text-base")}
      >
        {unit}
      </span>
      {value}
    </p>
  );
};

export const WaitingBadge = ({
  label,
  tone = "amber",
}: {
  label: string;
  tone?: "amber" | "slate";
}): ReactElement => (
  <span
    className={cn(
      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
      tone === "amber"
        ? "bg-amber-50 text-amber-800 ring-amber-200"
        : "bg-slate-50 text-slate-700 ring-slate-200",
    )}
  >
    <HourglassMediumIcon size={12} weight="bold" aria-hidden="true" />
    {label}
  </span>
);

export const transferSentence = (
  transfer: Pick<Transfer, "from" | "to" | "amount">,
  household: Household,
): string => {
  const partner = partnerOf(household).name;
  const amount = money(transfer.amount, household.currency);
  return transfer.from === household.me
    ? `You paid ${partner} ${amount}`
    : `${partner} paid you ${amount}`;
};

const nudgeCopy = (
  nudge: Exclude<SalaryNudge, { kind: "none" }>,
): { title: string; body: string } => {
  const name = monthName(nudge.month, false);
  const also =
    nudge.others.length === 0
      ? ""
      : ` Also waiting: ${nudge.others.map((m) => monthName(m, false)).join(", ")}.`;
  if (nudge.kind === "mine") {
    return {
      title: `Add your ${name} salary`,
      body: `${name}'s by-salary costs aren't split yet, so they're not in this balance.${also}`,
    };
  }
  return {
    title: `Waiting for ${nudge.partner}'s ${name} salary`,
    body: `Until it's in, ${name}'s by-salary costs aren't split and aren't in this balance.${also}`,
  };
};

type BalanceCardProps = {
  household: Household;
  ledger: Ledger;
  nudge: SalaryNudge;
  lastTransfer: Transfer | null;
  headingRef?: Ref<HTMLHeadingElement>;
  nudgeId?: string;
  onAddSalary: (month: Month) => void;
  onShowHistory: () => void;
};

export const BalanceCard = ({
  household,
  ledger,
  nudge,
  lastTransfer,
  headingRef,
  nudgeId,
  onAddSalary,
  onShowHistory,
}: BalanceCardProps): ReactElement => {
  const headingId = useId();
  const headline = balanceHeadline(ledger.balance, household);
  const debtor =
    headline.kind === "owes" ? household.partners.find((p) => p.id === headline.debtor) : undefined;
  return (
    <section aria-labelledby={headingId} className={cardClass}>
      <div className="px-5 pt-4 pb-4">
        <div className="flex items-center gap-2">
          {debtor === undefined ? (
            <CheckCircleIcon
              size={20}
              weight="fill"
              className="text-emerald-600"
              aria-hidden="true"
            />
          ) : (
            <Avatar person={debtor} size={24} decorative />
          )}
          <h2
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className="text-sm font-medium text-slate-600 outline-none"
          >
            {headline.text}
          </h2>
        </div>
        <div className="mt-2">
          <MoneyHero
            amount={headline.kind === "owes" ? headline.amount : 0}
            currency={household.currency}
          />
        </div>
        <p className="mt-2 text-[13px] text-slate-500">
          {headline.kind === "even" ? "Nothing to settle" : "Across all months, after settle-ups"}
        </p>
      </div>
      {nudge.kind !== "none" && (
        <div id={nudgeId} className="border-t border-amber-200 bg-amber-50 px-5 pt-3.5 pb-4">
          <p className="text-[15px] font-semibold text-amber-900">{nudgeCopy(nudge).title}</p>
          <p className="mt-0.5 text-sm leading-snug text-amber-800">{nudgeCopy(nudge).body}</p>
          {nudge.kind === "mine" && (
            <button
              type="button"
              onClick={() => onAddSalary(nudge.month)}
              className="mt-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-slate-900 text-[15px] font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
            >
              Add {monthName(nudge.month, false)} salary
            </button>
          )}
        </div>
      )}
      {lastTransfer !== null && (
        <button
          type="button"
          onClick={onShowHistory}
          aria-haspopup="dialog"
          className="flex min-h-14 w-full items-center gap-3 border-t border-slate-100 px-5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-inset active:bg-slate-50"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-slate-500">Last settle-up</span>
            <span className="block truncate text-sm text-slate-800 tabular-nums">
              {shortDay(lastTransfer.date)} · {transferSentence(lastTransfer, household)}
            </span>
          </span>
          <CaretRightIcon size={16} weight="bold" className="text-slate-300" aria-hidden="true" />
        </button>
      )}
    </section>
  );
};

const monthNet = (summary: MonthSummary, household: Household): string => {
  if (summary.balance.kind === "even") return "Even";
  const partner = partnerOf(household).name;
  const amount = money(summary.balance.amount, household.currency);
  return summary.balance.from === household.me
    ? `You owe ${partner} ${amount}`
    : `${partner} owes you ${amount}`;
};

const monthWaiting = (summary: MonthSummary, household: Household): string | null =>
  summary.waitingTotal > 0 ? waitingLabel(summary.weights, household) : null;

export const monthRowLabel = (summary: MonthSummary, household: Household): string =>
  [
    monthName(summary.month),
    money(summary.total, household.currency),
    monthWaiting(summary, household) ?? monthNet(summary, household),
  ].join(", ");

export const MonthRowContent = ({
  summary,
  household,
  currentYear,
}: {
  summary: MonthSummary;
  household: Household;
  currentYear: string;
}): ReactElement => {
  const ratio = ratioPercent(summary.weights, household);
  const waiting = monthWaiting(summary, household);
  const parts = [
    summary.equalTotal > 0 ? `50/50 ${plainAmount(summary.equalTotal, household.currency)}` : null,
    summary.incomeTotal > 0
      ? `By salary ${plainAmount(summary.incomeTotal, household.currency)}`
      : null,
    summary.incomeTotal > 0 && ratio !== null ? `${ratio.mine}/${ratio.theirs}` : null,
  ].filter((p) => p !== null);
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-base leading-snug font-medium text-slate-900">
            {monthName(summary.month, !summary.month.startsWith(currentYear))}
          </span>
          <span className="text-base font-medium text-slate-900 tabular-nums">
            {money(summary.total, household.currency)}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[13px] text-slate-500 tabular-nums">
          {parts.join(" · ")}
        </span>
        <span className="mt-1.5 block">
          {waiting === null ? (
            <span className="text-[13px] font-medium text-slate-700 tabular-nums">
              {monthNet(summary, household)}
            </span>
          ) : (
            <WaitingBadge label={waiting} />
          )}
        </span>
      </span>
      <CaretRightIcon
        size={16}
        weight="bold"
        className="shrink-0 text-slate-300"
        aria-hidden="true"
      />
    </>
  );
};

export const monthRowClass =
  "flex min-h-[76px] items-center gap-3 px-5 py-3 outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-inset active:bg-slate-50";

export const MonthsHeading = (): ReactElement => (
  <h2 className={cn(sectionLabelClass, "px-5 pt-5 pb-2")}>Months</h2>
);

const dockSecondary =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-100 text-base font-medium text-slate-900 outline-none transition focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98]";

export const dockPrimaryClass =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 text-base font-medium text-white outline-none transition focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98]";

export const ExpensesDock = ({
  showSettle,
  settleWaiting,
  settleDescribedBy,
  importAction,
  onSettleUp,
  onAdd,
}: {
  showSettle: boolean;
  settleWaiting: boolean;
  settleDescribedBy: string | null;
  importAction: ReactNode;
  onSettleUp: () => void;
  onAdd: () => void;
}): ReactElement => (
  <div
    className={cn(
      "grid shrink-0 gap-2 border-t border-slate-100 bg-white px-4 py-3",
      showSettle ? "grid-cols-[1fr_1fr_auto]" : "grid-cols-[1fr_auto]",
    )}
  >
    {showSettle && (
      <button
        type="button"
        onClick={onSettleUp}
        aria-haspopup="dialog"
        aria-describedby={settleDescribedBy ?? undefined}
        className={dockSecondary}
      >
        {settleWaiting ? (
          <HourglassMediumIcon size={20} className="text-amber-700" aria-hidden="true" />
        ) : (
          <ArrowsLeftRightIcon size={20} aria-hidden="true" />
        )}
        Settle up
      </button>
    )}
    {importAction}
    <button
      type="button"
      onClick={onAdd}
      aria-label="Add expense"
      aria-haspopup="dialog"
      className="grid size-12 place-items-center rounded-2xl bg-slate-100 text-slate-900 transition outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-95"
    >
      <PlusIcon size={22} weight="bold" />
    </button>
  </div>
);

export const EmptyExpenses = (): ReactElement => (
  <div className="flex flex-1 items-center justify-center overflow-y-auto bg-white px-8">
    <div className="-mt-6 w-full max-w-sm">
      <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-slate-100">
        <ReceiptIcon size={34} weight="duotone" className="text-slate-400" aria-hidden="true" />
      </div>
      <h2 className="text-center text-lg font-semibold text-slate-900">No shared expenses yet</h2>
      <p className="mt-1 text-center text-sm leading-relaxed text-slate-600">
        Import a bank statement or add one by hand. Each expense goes in one of two lists:
      </p>
      <dl className="mt-5 space-y-3">
        <div className="rounded-2xl bg-slate-50 px-4 py-3">
          <dt className="text-[15px] font-semibold text-slate-900">50/50</dt>
          <dd className="mt-0.5 text-sm leading-snug text-slate-600">
            One-off things like flights or furniture. Each pays half.
          </dd>
        </div>
        <div className="rounded-2xl bg-slate-50 px-4 py-3">
          <dt className="text-[15px] font-semibold text-slate-900">By salary</dt>
          <dd className="mt-0.5 text-sm leading-snug text-slate-600">
            Monthly costs like rent. Split by what each of you earned that month.
          </dd>
        </div>
      </dl>
    </div>
  </div>
);

export const SettleHistoryList = ({
  transfers,
  household,
  onRemove,
}: {
  transfers: readonly Transfer[];
  household: Household;
  onRemove: (transfer: Transfer, trigger: HTMLButtonElement) => void;
}): ReactElement =>
  transfers.length === 0 ? (
    <p className="px-5 py-6 text-center text-sm text-slate-600">No settle-ups yet.</p>
  ) : (
    <ul className="divide-y divide-slate-100 px-5">
      {transfers.map((t) => (
        <li key={t.id} className="flex min-h-14 items-center gap-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium text-slate-900">{longDay(t.date)}</span>
            <span className="block truncate text-sm text-slate-600 tabular-nums">
              {transferSentence(t, household)}
            </span>
          </span>
          <button
            type="button"
            onClick={(e) => onRemove(t, e.currentTarget)}
            aria-label={`Remove settle-up of ${money(t.amount, household.currency)} on ${longDay(t.date)}`}
            className={cn(iconButtonClass, "-mr-2.5")}
          >
            <TrashIcon size={18} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
