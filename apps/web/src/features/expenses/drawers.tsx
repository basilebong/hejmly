import {
  afterRemovingTransfer,
  amountForInput,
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
  monthOf,
  partnerOf,
  settleUpState,
  type Transfer,
  type Weights,
} from "@hejmly/app-expenses/shared";
import {
  type BalanceFreshness,
  ExpenseForm,
  money,
  moneyParts,
  monthName,
  SalaryForm,
  SettleHistoryList,
  SettleUpForm,
} from "@hejmly/app-expenses/ui";
import { type QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";

import { ConfirmDrawer } from "@/components/ConfirmDrawer";
import { FormDrawer } from "@/components/FormDrawer";
import {
  createExpenseMutation,
  createTransferMutation,
  type ExpensesCacheEnv,
  monthQuery,
  removeExpenseMutation,
  removeTransferMutation,
  setSalaryMutation,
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
  target: ExpenseTarget | null;
  onClose: () => void;
  onClosed: () => void;
  onDeleted?: () => void;
};

export const ExpenseDrawer = ({
  env,
  household,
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
  month: Month | null;
  onClose: () => void;
  onClosed: () => void;
  onSaved?: () => void;
};

export const SalaryDrawer = ({
  env,
  household,
  month,
  onClose,
  onClosed,
  onSaved,
}: SalaryDrawerProps): ReactElement => {
  const [last, setLast] = useState<Month | null>(month);
  if (month !== null && month !== last) setLast(month);
  const shown = month ?? last;
  const detail = useQuery({
    ...monthQuery(env, shown ?? monthOf(localDay(new Date()))),
    enabled: shown !== null && month !== null,
  });
  const save = useMutation(setSalaryMutation(env));
  const me = meOf(household);
  const partner = partnerOf(household);
  const name = shown === null ? "" : monthName(shown, false);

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

type SettleUpDrawerProps = {
  env: ExpensesCacheEnv;
  overview: ExpensesOverview;
  today: Day;
  open: boolean;
  balance: BalanceFreshness;
  onCheckAgain: () => void;
  onClose: () => void;
  onClosed: () => void;
};

const copyAmount = async (plain: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(plain);
    toast.success("Amount copied");
  } catch {
    toast.error(`Couldn't copy. The amount is ${plain}.`);
  }
};

export const SettleUpDrawer = ({
  env,
  overview,
  today,
  open,
  balance,
  onCheckAgain,
  onClose,
  onClosed,
}: SettleUpDrawerProps): ReactElement => {
  const record = useMutation(createTransferMutation(env));
  const state = settleUpState(overview.ledger);
  return (
    <FormDrawer
      open={open}
      title={state.kind === "even" ? "You're even" : "Settle up"}
      description={
        state.kind === "even"
          ? "Nothing to settle right now."
          : state.from === overview.me
            ? "Hejmly doesn't move money. Make the transfer in your banking app, then record it here."
            : `Hejmly doesn't move money. When ${partnerOf(overview).name}'s transfer arrives, record it here.`
      }
      onClose={onClose}
      onClosed={onClosed}
    >
      <SettleUpForm
        state={state}
        household={overview}
        today={today}
        balance={balance}
        onCheckAgain={onCheckAgain}
        onCopy={(plain) => void copyAmount(plain)}
        onRecord={(date) => {
          if (state.kind !== "ready") return;
          record.mutate(
            {
              input: { date, from: state.from, to: state.to, amount: state.amount },
              key: newKey(),
            },
            { onSuccess: () => toast.success("Settle-up recorded") },
          );
          onClose();
        }}
        onClose={onClose}
      />
    </FormDrawer>
  );
};

type HistoryDrawerProps = {
  env: ExpensesCacheEnv;
  overview: ExpensesOverview;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
};

export const HistoryDrawer = ({
  env,
  overview,
  open,
  onClose,
  onClosed,
}: HistoryDrawerProps): ReactElement => {
  const [confirming, setConfirming] = useState<Transfer | null>(null);
  const remove = useMutation(removeTransferMutation(env));
  return (
    <>
      <FormDrawer
        open={open}
        title="Settle-ups"
        description="Remove one only if it was recorded by mistake."
        onClose={onClose}
        onClosed={() => {
          if (confirming === null) onClosed();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto pb-[max(env(safe-area-inset-bottom),1rem)]">
          <SettleHistoryList
            transfers={overview.transfers}
            household={overview}
            onRemove={(t) => {
              setConfirming(t);
              onClose();
            }}
          />
        </div>
      </FormDrawer>
      <ConfirmDrawer
        open={confirming !== null}
        title="Remove this settle-up?"
        description={
          confirming === null
            ? ""
            : `${afterRemovingTransfer(confirming, overview.ledger.balance, overview, (n) => money(n, overview.currency))} Use this only if it was recorded by mistake.`
        }
        confirmLabel="Remove settle-up"
        onConfirm={() => {
          if (confirming !== null) {
            remove.mutate(
              { id: confirming.id },
              { onSuccess: () => toast.success("Settle-up removed") },
            );
          }
          setConfirming(null);
        }}
        onClose={() => setConfirming(null)}
        onClosed={onClosed}
      />
    </>
  );
};
