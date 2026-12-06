import type { UserId } from "@hejmly/core/shared";
import { ArrowRightIcon, CopySimpleIcon, TrashIcon } from "@phosphor-icons/react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { match } from "ts-pattern";
import {
  amountForInput,
  type CreateExpenseInput,
  type Day,
  type ExpenseDraft,
  type ExpenseDraftErrors,
  type Household,
  type MoneyFormat,
  type Month,
  meOf,
  minorDigits,
  monthOf,
  parseExpenseDraft,
  parseMoneyInput,
  parseSalaryDraft,
  partnerOf,
  ratioPercent,
  type Salary,
  type SettleUpState,
  splitHelp,
  tryParseDay,
  type Weights,
} from "../shared/index.ts";
import { Avatar } from "./Avatar.tsx";
import {
  chipOptionClass,
  drawerFooterClass,
  errorBoxClass,
  fieldLabelClass,
  ghostButtonClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "./classes.ts";
import { cn } from "./cn.ts";
import { longDay, money, monthName } from "./format.ts";
import { MoneyHero } from "./Home.tsx";
import { RatioBar } from "./Month.tsx";
import { SplitPicker } from "./SplitPicker.tsx";

const FormShell = ({
  onSubmit,
  footer,
  children,
}: {
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  footer: ReactNode;
  children: ReactNode;
}): ReactElement => (
  <form noValidate onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
    <div className={drawerFooterClass}>{footer}</div>
  </form>
);

const FieldError = ({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}): ReactElement | null =>
  message === undefined ? null : (
    <p id={id} role="alert" className={cn(errorBoxClass, "mt-2")}>
      {message}
    </p>
  );

const describedBy = (id: string, message: string | undefined) =>
  message === undefined ? {} : { "aria-invalid": true, "aria-describedby": id };

type AmountFieldProps = {
  id: string;
  label: string;
  currencyUnit: string;
  value: string;
  error: string | undefined;
  autoFocus: boolean;
  enterKeyHint: "next" | "done";
  onChange: (next: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
};

export const AmountField = ({
  id,
  label,
  currencyUnit,
  value,
  error,
  autoFocus,
  enterKeyHint,
  onChange,
  inputRef,
}: AmountFieldProps): ReactElement => {
  const errorId = `${id}-error`;
  const ownRef = useRef<HTMLInputElement | null>(null);
  const ref = inputRef ?? ownRef;
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus, ref]);
  return (
    <div>
      <label htmlFor={id} className={fieldLabelClass}>
        {label}
      </label>
      <div className="relative mt-1.5">
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-base text-slate-500">
          {currencyUnit}
        </span>
        <input
          id={id}
          ref={ref}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          placeholder="0.00"
          value={value}
          {...describedBy(errorId, error)}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            inputClass,
            "mt-0 min-h-14 pl-[3.75rem] text-xl font-semibold tabular-nums",
          )}
        />
      </div>
      <FieldError id={errorId} message={error} />
    </div>
  );
};

const PayerPicker = ({
  labelledBy,
  household,
  value,
  onChange,
}: {
  labelledBy: string;
  household: Household;
  value: UserId | null;
  onChange: (next: UserId) => void;
}): ReactElement => {
  const ordered = [meOf(household), partnerOf(household)];
  return (
    <RadioGroup.Root
      aria-labelledby={labelledBy}
      value={value ?? ""}
      onValueChange={(next) => {
        const picked = ordered.find((p) => p.id === next);
        if (picked !== undefined) onChange(picked.id);
      }}
      className="mt-1.5 flex flex-wrap gap-2"
    >
      {ordered.map((p) => (
        <RadioGroup.Item key={p.id} value={p.id} className={chipOptionClass}>
          <Avatar person={p} size={28} decorative />
          {p.id === household.me ? "Me" : p.name}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
};

const importedPayerLine = (id: UserId | null, household: Household): string =>
  id === household.me
    ? "You, from your statement. An imported expense keeps its payer."
    : `${household.partners.find((p) => p.id === id)?.name ?? "Your partner"}, from their statement. An imported expense keeps its payer.`;

export type ExpenseFormProps = {
  mode: "add" | "edit";
  household: Household;
  format: MoneyFormat;
  currencyUnit: string;
  initial: ExpenseDraft;
  weightsFor: (month: Month) => Weights | null;
  importedOn: Day | null;
  onSubmit: (input: CreateExpenseInput) => void;
  onCancel: () => void;
  onDelete: ((trigger: HTMLButtonElement) => void) | null;
};

export const ExpenseForm = ({
  mode,
  household,
  format,
  currencyUnit,
  initial,
  weightsFor,
  importedOn,
  onSubmit,
  onCancel,
  onDelete,
}: ExpenseFormProps): ReactElement => {
  const [draft, setDraft] = useState<ExpenseDraft>(initial);
  const [errors, setErrors] = useState<ExpenseDraftErrors>({});
  const formRef = useRef<HTMLDivElement>(null);
  const [failedSubmits, setFailedSubmits] = useState(0);
  useEffect(() => {
    if (failedSubmits > 0) {
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    }
  }, [failedSubmits]);
  const ids = {
    amount: useId(),
    description: useId(),
    date: useId(),
    paidBy: useId(),
    split: useId(),
  };

  const set = <K extends keyof ExpenseDraft>(key: K, value: ExpenseDraft[K]): void =>
    setDraft((d) => ({ ...d, [key]: value }));

  const day = tryParseDay(draft.date);
  const month = day === null ? null : monthOf(day);
  const parsedAmount = parseMoneyInput(draft.amount, format);
  const help = splitHelp(
    {
      amount: parsedAmount.kind === "ok" && parsedAmount.value > 0 ? parsedAmount.value : null,
      paidBy: draft.paidBy,
      split: draft.split,
      month,
      weights: month === null ? null : weightsFor(month),
    },
    household,
    (n) => money(n, household.currency),
  );

  const handleSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const result = parseExpenseDraft(draft, format);
    if (result.kind === "ok") {
      setErrors({});
      onSubmit(result.value);
      return;
    }
    setErrors(result.error);
    setFailedSubmits((n) => n + 1);
  };

  return (
    <FormShell
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="submit" className={primaryButtonClass}>
            {mode === "add" ? "Add expense" : "Save changes"}
          </button>
          <button type="button" onClick={onCancel} className={ghostButtonClass}>
            Cancel
          </button>
        </>
      }
    >
      <div ref={formRef} className="mt-1 space-y-5">
        <AmountField
          id={ids.amount}
          label="Amount"
          currencyUnit={currencyUnit}
          value={draft.amount}
          error={errors.amount}
          autoFocus={mode === "add"}
          enterKeyHint="next"
          onChange={(next) => set("amount", next)}
        />
        <div>
          <label htmlFor={ids.description} className={fieldLabelClass}>
            Description
          </label>
          <input
            id={ids.description}
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="next"
            maxLength={200}
            placeholder="Rent, groceries, flights…"
            value={draft.description}
            {...describedBy(`${ids.description}-error`, errors.description)}
            onChange={(e) => set("description", e.target.value)}
            className={inputClass}
          />
          <FieldError id={`${ids.description}-error`} message={errors.description} />
        </div>
        <div>
          <label htmlFor={ids.date} className={fieldLabelClass}>
            Date
          </label>
          <input
            id={ids.date}
            type="date"
            inputMode="none"
            autoComplete="off"
            autoCapitalize="off"
            min="2000-01-01"
            max="2099-12-31"
            value={draft.date}
            {...describedBy(`${ids.date}-error`, errors.date)}
            onChange={(e) => set("date", e.target.value)}
            className={inputClass}
          />
          <FieldError id={`${ids.date}-error`} message={errors.date} />
        </div>
        <fieldset>
          <legend id={ids.paidBy} className={fieldLabelClass}>
            Paid by
          </legend>
          {importedOn === null ? (
            <PayerPicker
              labelledBy={ids.paidBy}
              household={household}
              value={draft.paidBy}
              onChange={(next) => set("paidBy", next)}
            />
          ) : (
            <p className="mt-1.5 text-[15px] text-slate-700">
              {importedPayerLine(draft.paidBy, household)}
            </p>
          )}
          <FieldError id={`${ids.paidBy}-error`} message={errors.paidBy} />
        </fieldset>
        <fieldset>
          <legend id={ids.split} className={cn(fieldLabelClass, "mb-1.5")}>
            Split
          </legend>
          <SplitPicker
            labelledBy={ids.split}
            value={draft.split}
            onChange={(next) => set("split", next)}
          />
          <p aria-live="polite" className="mt-2 text-[13px] text-slate-600 tabular-nums">
            {help}
          </p>
        </fieldset>
        {importedOn !== null && (
          <p className="mt-6 text-sm text-slate-600">
            Imported from a statement · {longDay(importedOn)}
          </p>
        )}
        {onDelete !== null && (
          <button
            type="button"
            onClick={(e) => onDelete(e.currentTarget)}
            className="-mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 text-base font-medium text-rose-700 outline-none focus-visible:ring-2 focus-visible:ring-rose-700 active:bg-rose-50"
          >
            <TrashIcon size={20} aria-hidden="true" />
            Delete expense
          </button>
        )}
      </div>
    </FormShell>
  );
};

export type SalaryFormProps = {
  month: Month;
  household: Household;
  format: MoneyFormat;
  currencyUnit: string;
  current: Salary | null;
  previous: Salary | null;
  partnerSalary: Salary | null;
  incomeTotal: number;
  onSubmit: (amount: number) => void;
  onCancel: () => void;
};

export const SalaryForm = ({
  month,
  household,
  format,
  currencyUnit,
  current,
  previous,
  partnerSalary,
  incomeTotal,
  onSubmit,
  onCancel,
}: SalaryFormProps): ReactElement => {
  const [value, setValue] = useState(
    current === null ? "" : amountForInput(current.amount, format),
  );
  const [error, setError] = useState<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const partner = partnerOf(household);
  const me = meOf(household);
  const name = monthName(month, false);
  const parsed = parseSalaryDraft(value, format);

  const preview = (): ReactNode => {
    if (parsed.kind === "err") return null;
    if (partnerSalary === null) {
      return `${partner.name} hasn't added their ${name} salary yet. The split shows once they do.`;
    }
    const total = parsed.value + partnerSalary.amount;
    if (total === 0) return null;
    const salaries: readonly [number, number] =
      household.partners[0].id === me.id
        ? [parsed.value, partnerSalary.amount]
        : [partnerSalary.amount, parsed.value];
    const ratio = ratioPercent({ kind: "ready", salaries }, household);
    if (ratio === null) return null;
    return (
      <>
        <p>
          With {partner.name}'s {money(partnerSalary.amount, household.currency)}, {name}'s
          by-salary costs ({money(incomeTotal, household.currency)}) split{" "}
          <strong className="font-semibold text-slate-900">
            {ratio.mine} / {ratio.theirs}
          </strong>
          .
        </p>
        <div className="mt-2.5">
          <RatioBar mine={ratio.mine} myId={me.id} partnerId={partner.id} decorative />
        </div>
      </>
    );
  };
  const shown = preview();

  return (
    <FormShell
      onSubmit={(e) => {
        e.preventDefault();
        match(parsed)
          .with({ kind: "ok" }, (r) => {
            setError(undefined);
            onSubmit(r.value);
          })
          .with({ kind: "err" }, (r) => {
            setError(r.error);
            inputRef.current?.focus();
          })
          .exhaustive();
      }}
      footer={
        <>
          <button type="submit" className={primaryButtonClass}>
            Save salary
          </button>
          <button type="button" onClick={onCancel} className={ghostButtonClass}>
            Cancel
          </button>
        </>
      }
    >
      <div className="mt-1">
        <AmountField
          id={id}
          label="Salary"
          currencyUnit={currencyUnit}
          value={value}
          error={error}
          autoFocus
          enterKeyHint="done"
          inputRef={inputRef}
          onChange={setValue}
        />
        {previous !== null && (
          <button
            type="button"
            onClick={() => {
              setValue(amountForInput(previous.amount, format));
              inputRef.current?.focus();
            }}
            className={cn(chipOptionClass, "mt-3 pl-3.5")}
          >
            <CopySimpleIcon size={16} aria-hidden="true" />
            Same as {monthName(previous.month, false)} ·{" "}
            {money(previous.amount, household.currency)}
          </button>
        )}
        {shown !== null && (
          <div className="mt-4 rounded-xl bg-slate-50 p-3.5 text-sm leading-snug text-slate-700">
            {shown}
          </div>
        )}
        <p className="mt-3 text-[13px] leading-relaxed text-slate-600">
          Use the same kind of figure every month, for example take-home pay.
        </p>
      </div>
    </FormShell>
  );
};

export type SettleUpFormProps = {
  state: SettleUpState;
  household: Household;
  today: Day;
  onCopy: (plain: string) => void;
  balance: BalanceFreshness;
  onCheckAgain: () => void;
  onRecord: (date: Day) => void;
  onClose: () => void;
};

export type BalanceFreshness = "fresh" | "checking" | "unchecked";

const balanceStatus = (balance: BalanceFreshness): string =>
  match(balance)
    .with("fresh", () => "")
    .with("checking", () => "Checking the balance…")
    .with("unchecked", () => "Couldn't check the balance. Check again before you pay.")
    .exhaustive();

const waitingNote = (waiting: readonly Month[]): string | null =>
  waiting.length === 0
    ? null
    : `${waiting.map((m) => monthName(m, false)).join(", ")} ${waiting.length === 1 ? "is" : "are"} still waiting for salaries. Those by-salary costs are added to the balance once they're in.`;

export const plainForCopy = (minor: number, currency: string): string => {
  const digits = minorDigits(currency);
  return (minor / 10 ** digits).toFixed(digits);
};

export const SettleUpForm = ({
  state,
  household,
  today,
  balance,
  onCheckAgain,
  onCopy,
  onRecord,
  onClose,
}: SettleUpFormProps): ReactElement => {
  const [date, setDate] = useState<string>(today);
  const [error, setError] = useState<string | undefined>(undefined);
  const dateId = useId();
  const closeButton = (
    <button type="button" onClick={onClose} className={secondaryButtonClass}>
      Close
    </button>
  );
  return match(state)
    .with({ kind: "even" }, (s) => (
      <FormShell onSubmit={(e) => e.preventDefault()} footer={closeButton}>
        <p className="text-sm leading-relaxed text-slate-700">Nothing to settle right now.</p>
        {waitingNote(s.waiting) !== null && (
          <p className="mt-3 text-[13px] leading-relaxed text-amber-800">
            {waitingNote(s.waiting)}
          </p>
        )}
      </FormShell>
    ))
    .with({ kind: "ready" }, (s) => {
      const payer = household.partners.find((p) => p.id === s.from);
      const receiver = household.partners.find((p) => p.id === s.to);
      const partner = partnerOf(household).name;
      return (
        <FormShell
          onSubmit={(e) => {
            e.preventDefault();
            if (balance !== "fresh") return;
            const day = tryParseDay(date);
            if (day === null || day > today) {
              setError("Pick a date up to today.");
              return;
            }
            setError(undefined);
            onRecord(day);
          }}
          footer={
            <>
              {balance === "unchecked" ? (
                <button type="button" onClick={onCheckAgain} className={primaryButtonClass}>
                  Check again
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={balance !== "fresh"}
                  className={cn(primaryButtonClass, "disabled:opacity-60")}
                >
                  {balance === "fresh" ? "Record settle-up" : "Checking the balance…"}
                </button>
              )}
              <button type="button" onClick={onClose} className={ghostButtonClass}>
                Cancel
              </button>
            </>
          }
        >
          <p role="status" className="sr-only">
            {balanceStatus(balance)}
          </p>
          <div
            className={cn(
              "rounded-2xl bg-slate-50 px-4 pt-4 pb-2 text-center transition-opacity motion-reduce:transition-none",
              balance !== "fresh" && "opacity-50",
            )}
          >
            <div className="flex items-center justify-center gap-3" aria-hidden="true">
              {payer !== undefined && <Avatar person={payer} size={40} decorative />}
              <ArrowRightIcon size={20} weight="bold" className="text-slate-500" />
              {receiver !== undefined && <Avatar person={receiver} size={40} decorative />}
            </div>
            <p className="mt-2.5 text-sm text-slate-600">
              {s.from === household.me ? `You pay ${partner}` : `${partner} pays you`}
            </p>
            <div className="mt-1">
              <MoneyHero amount={s.amount} currency={household.currency} size="md" />
            </div>
            <button
              type="button"
              disabled={balance !== "fresh"}
              onClick={() => onCopy(plainForCopy(s.amount, household.currency))}
              className="mx-auto mt-1.5 flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium text-slate-700 outline-none focus-visible:ring-2 focus-visible:ring-slate-900 active:bg-slate-200"
            >
              <CopySimpleIcon size={16} aria-hidden="true" />
              Copy amount
            </button>
          </div>
          <div className="mt-5">
            <label htmlFor={dateId} className={fieldLabelClass}>
              Transfer date
            </label>
            <input
              id={dateId}
              type="date"
              inputMode="none"
              autoComplete="off"
              autoCapitalize="off"
              max={today}
              value={date}
              {...describedBy(`${dateId}-error`, error)}
              onChange={(e) => setDate(e.target.value)}
              className={inputClass}
            />
            <FieldError id={`${dateId}-error`} message={error} />
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-slate-600">
            Covers everything that's final up to now. Afterwards the balance is{" "}
            {money(0, household.currency)}.
          </p>
          {waitingNote(s.waiting) !== null && (
            <p className="mt-2 text-[13px] leading-relaxed text-amber-800">
              {waitingNote(s.waiting)}
            </p>
          )}
        </FormShell>
      );
    })
    .exhaustive();
};
