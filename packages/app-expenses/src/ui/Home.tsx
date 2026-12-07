import {
  ArrowsLeftRightIcon,
  CaretRightIcon,
  CheckCircleIcon,
  DotsThreeIcon,
  FileXIcon,
  HourglassMediumIcon,
  PlusIcon,
  ReceiptIcon,
} from "@phosphor-icons/react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { type ReactElement, type ReactNode, type Ref, useId } from "react";
import { match } from "ts-pattern";
import {
  type ArchivedMonth,
  balanceHeadline,
  type Household,
  type Ledger,
  type Month,
  type MonthSummary,
  monthNamer,
  monthOutcomeText,
  monthShareText,
  monthStatusLabel,
  monthsSentence,
  notSettleableBalance,
  pairOf,
  ratioPercent,
  restText,
  type SalaryNudge,
  type SettleUpState,
  settleUpNotes,
  waitingLabel,
} from "../shared/index.ts";
import { Avatar } from "./Avatar.tsx";
import { cardClass, iconButtonClass, sectionLabelClass } from "./classes.ts";
import { cn } from "./cn.ts";
import { money, moneyParts, monthName, plainAmount, shortDate } from "./format.ts";

const menuItemClass =
  "flex min-h-11 w-full cursor-default select-none items-center gap-3 px-3.5 py-2.5 text-[14px] font-medium outline-none data-[highlighted]:bg-slate-50";

const menuContentClass =
  "z-50 w-[240px] overflow-hidden rounded-2xl border border-slate-200/80 bg-white py-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.18),0_2px_6px_rgba(15,23,42,0.06)]";

export const ExpensesTopBar = ({
  partnerName,
  onForgetLayouts,
}: {
  partnerName: string | null;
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

export const SettledBadge = ({
  label,
  tone,
}: {
  label: string;
  tone: "settled" | "archived";
}): ReactElement => (
  <span
    className={cn(
      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
      tone === "settled"
        ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
        : "bg-slate-100 text-slate-700 ring-slate-200",
    )}
  >
    <CheckCircleIcon size={12} weight="bold" aria-hidden="true" />
    {label}
  </span>
);

export const settleUpReason = (state: SettleUpState, name: (month: Month) => string): string =>
  ["Nothing to settle right now.", ...settleUpNotes(state, name)].join(" ");

const SettleScope = ({
  state,
  household,
  name,
  reasonId,
}: {
  state: SettleUpState;
  household: Household;
  name: (month: Month) => string;
  reasonId: string | undefined;
}): ReactElement | null =>
  match(state)
    .with({ kind: "nothing" }, (s) =>
      s.notEnded.length === 0 && s.waiting.length === 0 ? null : (
        <p
          id={reasonId}
          className="border-t border-slate-100 px-5 py-3 text-[13px] leading-snug text-slate-600"
        >
          {settleUpReason(s, name)}
        </p>
      ),
    )
    .with({ kind: "ready", partial: false }, (s) => (
      <p className="border-t border-slate-100 px-5 py-3 text-[13px] leading-snug text-slate-600">
        Settle up covers {monthsSentence(s.months, name)}.
      </p>
    ))
    .with({ kind: "ready", partial: true }, (s) => {
      const headline = balanceHeadline(s.balance, household);
      return (
        <div className="border-t border-slate-100 px-5 pt-3 pb-3.5">
          <h3 className={sectionLabelClass}>Ready to settle now</h3>
          <p className="mt-1 flex items-baseline justify-between gap-3 text-[15px] text-slate-900">
            <span className="min-w-0">{monthsSentence(s.months, name)}</span>
            <span className="shrink-0 font-semibold tabular-nums">
              {headline.kind === "owes" ? money(headline.amount, household.currency) : "Even"}
            </span>
          </p>
          <p className="text-[13px] text-slate-600">
            {headline.kind === "owes" ? headline.text : "Nothing to pay for these months"}
          </p>
          {settleUpNotes(s, name).map((note) => (
            <p key={note} className="mt-1.5 text-[13px] leading-snug text-slate-600">
              {note}
            </p>
          ))}
        </div>
      );
    })
    .exhaustive();

const nudgeCopy = (
  nudge: Exclude<SalaryNudge, { kind: "none" }>,
  nameOf: (month: Month) => string,
): { title: string; body: string } => {
  const name = nameOf(nudge.month);
  const also =
    nudge.others.length === 0 ? "" : ` Also waiting: ${nudge.others.map(nameOf).join(", ")}.`;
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
  currentMonth: Month;
  ledger: Ledger;
  settle: SettleUpState;
  nudge: SalaryNudge;
  headingRef?: Ref<HTMLHeadingElement>;
  nudgeId?: string;
  settleReasonId?: string;
  onAddSalary: (month: Month) => void;
};

const balanceSubline = (
  ledger: Ledger,
  settle: SettleUpState,
  household: Household,
): { main: string; rest: string | null } => {
  if (ledger.balance.kind === "even") return { main: "Nothing open to settle", rest: null };
  if (settle.kind === "nothing") return { main: "In months you can't settle yet", rest: null };
  return {
    main: "Across months not settled yet",
    rest: restText(notSettleableBalance(ledger, pairOf(household)), household, (n) =>
      money(n, household.currency),
    ),
  };
};

export const BalanceCard = ({
  household,
  currentMonth,
  ledger,
  settle,
  nudge,
  headingRef,
  nudgeId,
  settleReasonId,
  onAddSalary,
}: BalanceCardProps): ReactElement => {
  const headingId = useId();
  const name = monthNamer(currentMonth, monthName);
  const headline = balanceHeadline(ledger.balance, household);
  const subline = balanceSubline(ledger, settle, household);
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
        <p className="mt-2 text-[13px] text-slate-500">{subline.main}</p>
        {subline.rest !== null && (
          <p className="mt-1 text-[13px] leading-snug text-slate-600">{subline.rest}</p>
        )}
      </div>
      <SettleScope state={settle} household={household} name={name} reasonId={settleReasonId} />
      {nudge.kind !== "none" && (
        <div id={nudgeId} className="border-t border-amber-200 bg-amber-50 px-5 pt-3.5 pb-4">
          <p className="text-[15px] font-semibold text-amber-900">{nudgeCopy(nudge, name).title}</p>
          <p className="mt-0.5 text-sm leading-snug text-amber-800">
            {nudgeCopy(nudge, name).body}
          </p>
          {nudge.kind === "mine" && (
            <button
              type="button"
              onClick={() => onAddSalary(nudge.month)}
              className="mt-3 flex min-h-11 w-full items-center justify-center rounded-xl bg-slate-900 text-[15px] font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
            >
              Add {name(nudge.month)} salary
            </button>
          )}
        </div>
      )}
    </section>
  );
};

const monthNet = (summary: MonthSummary, household: Household): string =>
  monthShareText(summary.balance, household, (n) => money(n, household.currency));

const monthWaiting = (summary: MonthSummary, household: Household): string | null =>
  summary.waitingTotal > 0 ? waitingLabel(summary.weights, household) : null;

const statusDate = (at: number): string => shortDate(at);

const settledLine = (summary: MonthSummary, household: Household): string | null =>
  summary.status.kind === "open"
    ? null
    : monthOutcomeText(summary.status.settlement, household, (n) => money(n, household.currency));

export const monthRowLabel = (summary: MonthSummary, household: Household): string =>
  [
    monthName(summary.month),
    money(summary.total, household.currency),
    settledLine(summary, household) ??
      monthWaiting(summary, household) ??
      monthNet(summary, household),
    monthStatusLabel(summary.status, statusDate),
  ]
    .filter((p) => p !== null)
    .join(", ");

export const archivedRowLabel = (archived: ArchivedMonth, household: Household): string =>
  [
    monthName(archived.month),
    money(archived.total, household.currency),
    monthOutcomeText(archived.settlement, household, (n) => money(n, household.currency)),
    "Settled, details deleted",
  ].join(", ");

const RowFrame = ({
  title,
  total,
  detail,
  status,
}: {
  title: string;
  total: string;
  detail: string | null;
  status: ReactNode;
}): ReactElement => (
  <>
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-base leading-snug font-medium text-slate-900">{title}</span>
        <span className="text-base font-medium text-slate-900 tabular-nums">{total}</span>
      </span>
      {detail !== null && (
        <span className="mt-0.5 block truncate text-[13px] text-slate-500 tabular-nums">
          {detail}
        </span>
      )}
      <span className="mt-1.5 block">{status}</span>
    </span>
    <CaretRightIcon
      size={16}
      weight="bold"
      className="shrink-0 text-slate-300"
      aria-hidden="true"
    />
  </>
);

export const MonthRowContent = ({
  summary,
  household,
  currentMonth,
}: {
  summary: MonthSummary;
  household: Household;
  currentMonth: Month;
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
  const title = monthNamer(currentMonth, monthName)(summary.month);
  const total = money(summary.total, household.currency);
  const settled = settledLine(summary, household);
  const label = monthStatusLabel(summary.status, statusDate);
  if (settled !== null && label !== null) {
    return (
      <RowFrame
        title={title}
        total={total}
        detail={settled}
        status={<SettledBadge label={label} tone="settled" />}
      />
    );
  }
  return (
    <RowFrame
      title={title}
      total={total}
      detail={parts.join(" · ")}
      status={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[13px] font-medium text-slate-700 tabular-nums">
            {monthNet(summary, household)}
          </span>
          {waiting !== null && <WaitingBadge label={waiting} />}
        </span>
      }
    />
  );
};

export const ArchivedRowContent = ({
  archived,
  household,
  currentMonth,
}: {
  archived: ArchivedMonth;
  household: Household;
  currentMonth: Month;
}): ReactElement => (
  <RowFrame
    title={monthNamer(currentMonth, monthName)(archived.month)}
    total={money(archived.total, household.currency)}
    detail={monthOutcomeText(archived.settlement, household, (n) => money(n, household.currency))}
    status={<SettledBadge label="Settled · details deleted" tone="archived" />}
  />
);

export const monthRowClass =
  "flex min-h-[76px] items-center gap-3 px-5 py-3 outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-inset active:bg-slate-50";

export const MonthsHeading = (): ReactElement => (
  <h2 className={cn(sectionLabelClass, "px-5 pt-5 pb-2")}>Months</h2>
);

const dockSecondary =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-100 text-base font-medium text-slate-900 outline-none transition focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98] motion-reduce:active:scale-100";

export const dockPrimaryClass =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 text-base font-medium text-white outline-none transition focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-[0.98] motion-reduce:active:scale-100";

export type DockSettle =
  | { kind: "hidden" }
  | { kind: "ready"; describedBy: string | null }
  | { kind: "blocked"; describedBy: string | null };

const SettleButton = ({
  settle,
  onPress,
}: {
  settle: Exclude<DockSettle, { kind: "hidden" }>;
  onPress: () => void;
}): ReactElement => {
  const blocked = settle.kind === "blocked";
  return (
    <button
      type="button"
      onClick={onPress}
      aria-haspopup={blocked ? undefined : "dialog"}
      aria-disabled={blocked ? true : undefined}
      aria-describedby={settle.describedBy ?? undefined}
      className={cn(dockSecondary, blocked && "text-slate-500 active:scale-100")}
    >
      {blocked ? (
        <HourglassMediumIcon size={20} aria-hidden="true" />
      ) : (
        <ArrowsLeftRightIcon size={20} aria-hidden="true" />
      )}
      Settle up
    </button>
  );
};

export const ExpensesDock = ({
  settle,
  importAction,
  onSettleUp,
  onAdd,
}: {
  settle: DockSettle;
  importAction: ReactNode;
  onSettleUp: () => void;
  onAdd: () => void;
}): ReactElement => (
  <div
    className={cn(
      "grid shrink-0 gap-2 border-t border-slate-100 bg-white px-4 py-3",
      settle.kind === "hidden" ? "grid-cols-[1fr_auto]" : "grid-cols-[1fr_1fr_auto]",
    )}
  >
    {match(settle)
      .with({ kind: "hidden" }, () => null)
      .with({ kind: "ready" }, { kind: "blocked" }, (s) => (
        <SettleButton settle={s} onPress={onSettleUp} />
      ))
      .exhaustive()}
    {importAction}
    <button
      type="button"
      onClick={onAdd}
      aria-label="Add expense"
      aria-haspopup="dialog"
      className="grid size-12 place-items-center rounded-2xl bg-slate-100 text-slate-900 transition outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 active:scale-95 motion-reduce:active:scale-100"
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
        Import a bank statement or add an expense by hand. Each expense goes in one of two lists:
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
            Monthly costs like rent. Split by what each of you earned that month. Each of you adds
            your own salary, and you both see both.
          </dd>
        </div>
      </dl>
    </div>
  </div>
);
