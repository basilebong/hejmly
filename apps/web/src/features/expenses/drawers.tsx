import {
  amountForInput,
  type Balance,
  type CreateExpenseInput,
  type Day,
  decimalSeparatorFor,
  diffExpense,
  type Expense,
  type ExpenseDraft,
  type ExpensesOverview,
  type Household,
  localDay,
  type MoneyFormat,
  type Month,
  type MonthDetail,
  meOf,
  minorDigits,
  monthNamer,
  monthOf,
  monthsSentence,
  partnerOf,
  SETTLEMENT_RETENTION_MS,
  settleUpNotes,
  settleUpState,
  type Weights,
} from "@hejmly/app-expenses/shared";
import {
  type BalanceFreshness,
  ExpenseForm,
  money,
  moneyParts,
  monthName,
  NothingToSettle,
  SalaryForm,
  SettleForm,
  settleUpReason,
} from "@hejmly/app-expenses/ui";
import { type QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";

import { ConfirmDrawer } from "@/components/ConfirmDrawer";
import { FormDrawer } from "@/components/FormDrawer";
import {
  createExpenseMutation,
  type ExpensesCacheEnv,
  monthLockLookup,
  monthQuery,
  removeExpenseMutation,
  setSalaryMutation,
  settleAllMutation,
  settleMonthMutation,
  unsettleMonthMutation,
  updateExpenseMutation,
} from "./cache.ts";
import { monthKey, OVERVIEW_KEY } from "./keys.ts";

export const moneyFormatFor = (currency: string): MoneyFormat => ({
  decimal: decimalSeparatorFor(),
  digits: minorDigits(currency),
});

export const currencyUnitFor = (currency: string): string => moneyParts(0, currency).unit;

export const weightsLookup =
  (qc: QueryClient) =>
  (month: Month): Weights | null =>
    qc.getQueryData<MonthDetail>(monthKey(month))?.summary.weights ??
    qc.getQueryData<ExpensesOverview>(OVERVIEW_KEY)?.ledger.months.find((m) => m.month === month)
      ?.weights ??
    null;

const newKey = (): string => crypto.randomUUID();

export type ExpenseTarget = { kind: "add"; date: Day } | { kind: "edit"; expense: Expense };

const draftFor = (
  target: ExpenseTarget,
  household: Household,
  format: MoneyFormat,
): ExpenseDraft =>
  target.kind === "add"
    ? { date: target.date, description: "", amount: "", paidBy: household.me, split: "equal" }
    : {
        date: target.expense.date,
        description: target.expense.description,
        amount: amountForInput(target.expense.amount, format),
        paidBy: target.expense.paidBy,
        split: target.expense.split,
      };

const inputOf = (expense: Expense): CreateExpenseInput => ({
  date: expense.date,
  description: expense.description,
  amount: expense.amount,
  paidBy: expense.paidBy,
  split: expense.split,
});

type ExpenseDrawerProps = {
  env: ExpensesCacheEnv;
  household: Household;
  currentMonth: Month;
  target: ExpenseTarget | null;
  onClose: () => void;
  onClosed: () => void;
  onDeleted?: () => void;
};

export const ExpenseDrawer = ({
  env,
  household,
  currentMonth,
  target,
  onClose,
  onClosed,
  onDeleted,
}: ExpenseDrawerProps): ReactElement => {
  const [last, setLast] = useState<ExpenseTarget | null>(target);
  const [confirming, setConfirming] = useState<Expense | null>(null);
  if (target !== null && target !== last) setLast(target);
  const shown = target ?? last;
  const create = useMutation(createExpenseMutation(env));
  const update = useMutation(updateExpenseMutation(env));
  const remove = useMutation(removeExpenseMutation(env));
  const format = moneyFormatFor(household.currency);
  const partner = partnerOf(household).name;

  const handleSubmit = (input: CreateExpenseInput): void => {
    if (shown === null) return;
    if (shown.kind === "add") {
      create.mutate({ input, key: newKey() });
    } else {
      const patch = diffExpense(inputOf(shown.expense), input);
      if (patch !== null) {
        update.mutate({ id: shown.expense.id, month: monthOf(shown.expense.date), input: patch });
      }
    }
    onClose();
  };

  return (
    <>
      <FormDrawer
        open={target !== null}
        title={shown?.kind === "edit" ? "Edit expense" : "Add expense"}
        description={
          shown?.kind === "edit"
            ? `Changes show up for ${partner} too.`
            : `Shared with ${partner}. You can edit or delete it later.`
        }
        onClose={onClose}
        onClosed={() => {
          if (confirming === null) onClosed();
        }}
      >
        {shown !== null && (
          <ExpenseForm
            key={shown.kind === "edit" ? shown.expense.id : "add"}
            mode={shown.kind}
            household={household}
            format={format}
            currencyUnit={currencyUnitFor(household.currency)}
            initial={draftFor(shown, household, format)}
            weightsFor={weightsLookup(env.qc)}
            lockOf={monthLockLookup(env.qc)}
            monthName={monthNamer(currentMonth, monthName)}
            importedOn={
              shown.kind === "edit" && shown.expense.origin === "import"
                ? localDay(new Date(shown.expense.createdAt))
                : null
            }
            onSubmit={handleSubmit}
            onCancel={onClose}
            onDelete={
              shown.kind === "edit"
                ? () => {
                    setConfirming(shown.expense);
                    onClose();
                  }
                : null
            }
          />
        )}
      </FormDrawer>
      <ConfirmDrawer
        open={confirming !== null}
        title="Delete this expense?"
        description={
          confirming === null
            ? ""
            : `“${confirming.description}” (${money(confirming.amount, household.currency)}) will be deleted for both of you. The balance updates right away.`
        }
        confirmLabel="Delete expense"
        onConfirm={() => {
          if (confirming !== null) {
            remove.mutate({ id: confirming.id, month: monthOf(confirming.date) });
            onDeleted?.();
          }
          setConfirming(null);
        }}
        onClose={() => setConfirming(null)}
        onClosed={onClosed}
      />
    </>
  );
};

type SalaryDrawerProps = {
  env: ExpensesCacheEnv;
  household: Household;
  currentMonth: Month;
  month: Month | null;
  onClose: () => void;
  onClosed: () => void;
  onSaved?: () => void;
};

export const SalaryDrawer = ({
  env,
  household,
  currentMonth,
  month,
  onClose,
  onClosed,
  onSaved,
}: SalaryDrawerProps): ReactElement => {
  const [last, setLast] = useState<Month | null>(month);
  if (month !== null && month !== last) setLast(month);
  const shown = month ?? last;
  const detail = useQuery({
    ...monthQuery(env, shown ?? currentMonth),
    enabled: shown !== null && month !== null,
  });
  const save = useMutation(setSalaryMutation(env));
  const me = meOf(household);
  const partner = partnerOf(household);
  const nameOf = monthNamer(currentMonth, monthName);
  const name = shown === null ? "" : nameOf(shown);

  return (
    <FormDrawer
      open={month !== null}
      title={`Your ${name} salary`}
      description={`${partner.name} sees this amount. It sets how ${name}'s by-salary costs are split.`}
      onClose={onClose}
      onClosed={onClosed}
    >
      {shown === null || detail.data === undefined ? (
        <div className="space-y-3 px-5 pb-8" role="status" aria-label="Loading">
          <div className="h-4 w-20 animate-pulse rounded bg-slate-100 motion-reduce:animate-none" />
          <div className="h-14 w-full animate-pulse rounded-xl bg-slate-100 motion-reduce:animate-none" />
        </div>
      ) : (
        <SalaryForm
          key={shown}
          month={shown}
          monthName={nameOf}
          household={household}
          format={moneyFormatFor(household.currency)}
          currencyUnit={currencyUnitFor(household.currency)}
          current={detail.data.salaries.find((s) => s.userId === me.id) ?? null}
          previous={detail.data.lastSalary}
          partnerSalary={detail.data.salaries.find((s) => s.userId === partner.id) ?? null}
          incomeTotal={detail.data.summary.incomeTotal}
          onSubmit={(amount) => {
            save.mutate({ month: shown, amount }, { onSuccess: () => onSaved?.() });
            onClose();
          }}
          onCancel={onClose}
        />
      )}
    </FormDrawer>
  );
};

const copyAmount = async (plain: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(plain);
    toast.success("Amount copied");
  } catch {
    toast.error(`Couldn't copy. The amount is ${plain}.`);
  }
};

const PAY_FIRST = "Hejmly doesn't move money. Pay in your banking app, then settle here.";

const purgeFromNow = (): number => Date.now() + SETTLEMENT_RETENTION_MS;

type SettleUpDrawerProps = {
  env: ExpensesCacheEnv;
  overview: ExpensesOverview;
  open: boolean;
  balance: BalanceFreshness;
  onCheckAgain: () => void;
  onClose: () => void;
  onClosed: () => void;
};

export const SettleUpDrawer = ({
  env,
  overview,
  open,
  balance,
  onCheckAgain,
  onClose,
  onClosed,
}: SettleUpDrawerProps): ReactElement => {
  const settle = useMutation(settleAllMutation(env));
  const nameOf = monthNamer(overview.currentMonth, monthName);
  const state = settleUpState(overview.ledger, overview.currentMonth);
  const title = state.kind === "nothing" ? "Nothing to settle" : "Settle up";
  const [lastTitle, setLastTitle] = useState(title);
  if (open && title !== lastTitle) setLastTitle(title);
  const shownTitle = open ? title : lastTitle;
  return (
    <FormDrawer
      open={open}
      title={shownTitle}
      description={
        shownTitle === "Settle up" ? PAY_FIRST : "Months can be settled once they have ended."
      }
      onClose={onClose}
      onClosed={onClosed}
    >
      {state.kind === "nothing" ? (
        <NothingToSettle reason={settleUpReason(state, nameOf)} onClose={onClose} />
      ) : (
        <SettleForm
          household={overview}
          months={state.months}
          monthName={nameOf}
          balance={state.balance}
          purgeAt={purgeFromNow()}
          notes={settleUpNotes(state, nameOf)}
          confirmLabel={`Settle ${monthsSentence(state.months, nameOf)}`}
          freshness={balance}
          onCopy={(plain) => void copyAmount(plain)}
          onCheckAgain={onCheckAgain}
          onSettle={() => {
            settle.mutate({ expected: state.balance, months: state.months });
            onClose();
          }}
          onClose={onClose}
        />
      )}
    </FormDrawer>
  );
};

type SettleMonthDrawerProps = {
  env: ExpensesCacheEnv;
  household: Household;
  currentMonth: Month;
  month: Month;
  balance: Balance | null;
  freshness: BalanceFreshness;
  onCheckAgain: () => void;
  onClose: () => void;
  onClosed: () => void;
};

export const SettleMonthDrawer = ({
  env,
  household,
  currentMonth,
  month,
  balance,
  freshness,
  onCheckAgain,
  onClose,
  onClosed,
}: SettleMonthDrawerProps): ReactElement => {
  const settle = useMutation(settleMonthMutation(env));
  const [last, setLast] = useState<Balance | null>(balance);
  if (balance !== null && balance !== last) setLast(balance);
  const shown = balance ?? last;
  const nameOf = monthNamer(currentMonth, monthName);
  const name = nameOf(month);
  return (
    <FormDrawer
      open={balance !== null}
      title={`Settle ${name}`}
      description={PAY_FIRST}
      onClose={onClose}
      onClosed={onClosed}
    >
      {shown !== null && (
        <SettleForm
          household={household}
          months={[month]}
          monthName={nameOf}
          balance={shown}
          purgeAt={purgeFromNow()}
          notes={[]}
          confirmLabel={shown.kind === "even" ? `Mark ${name} as settled` : `Settle ${name}`}
          freshness={freshness}
          onCopy={(plain) => void copyAmount(plain)}
          onCheckAgain={onCheckAgain}
          onSettle={() => {
            settle.mutate({ month, expected: shown });
            onClose();
          }}
          onClose={onClose}
        />
      )}
    </FormDrawer>
  );
};

type UndoSettlementDrawerProps = {
  env: ExpensesCacheEnv;
  currentMonth: Month;
  month: Month;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
};

export const UndoSettlementDrawer = ({
  env,
  currentMonth,
  month,
  open,
  onClose,
  onClosed,
}: UndoSettlementDrawerProps): ReactElement => {
  const undo = useMutation(unsettleMonthMutation(env));
  const name = monthNamer(currentMonth, monthName)(month);
  return (
    <ConfirmDrawer
      open={open}
      tone="neutral"
      title={`Undo the ${name} settlement?`}
      description={`${name} opens again so you can change it, and its balance goes back into what's open. Nothing is deleted. Settle it again when you're done.`}
      confirmLabel="Undo settlement"
      onConfirm={() => {
        undo.mutate({ month });
        onClose();
      }}
      onClose={onClose}
      onClosed={onClosed}
    />
  );
};
