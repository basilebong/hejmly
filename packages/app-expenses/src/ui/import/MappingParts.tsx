import { CaretRightIcon, WarningCircleIcon } from "@phosphor-icons/react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import { type ReactElement, type Ref, useId, useState } from "react";
import type { ReadRow, UnreadLine } from "../../shared/index.ts";
import { cardClass, chipOptionClass, sectionLabelClass } from "../classes.ts";
import { cn } from "../cn.ts";
import { longDay, plainAmount } from "../format.ts";

type ParsePreviewProps = {
  count: number;
  sample: readonly ReadRow[];
  currency: string;
  unreadTitle: string | null;
  unreadReasons: readonly string[];
  onShowAllUnread: (() => void) | null;
  unreadTotal: number;
  problem: string | null;
  problemRef?: Ref<HTMLParagraphElement>;
};

export const ParsePreview = ({
  count,
  sample,
  currency,
  unreadTitle,
  unreadReasons,
  onShowAllUnread,
  unreadTotal,
  problem,
  problemRef,
}: ParsePreviewProps): ReactElement => (
  <section aria-label="Preview" className={cardClass}>
    <div className="flex items-center justify-between px-4 pt-3 pb-1">
      <h2 className={sectionLabelClass}>Preview</h2>
      <p aria-live="polite" className="text-[13px] text-slate-500 tabular-nums">
        {count === 1 ? "1 row read" : `${count} rows read`}
      </p>
    </div>
    {sample.length > 0 && (
      <ul className="divide-y divide-slate-100">
        {sample.map((row) => (
          <li key={row.line} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] text-slate-900">{row.description}</p>
              <p className="text-[13px] text-slate-500">{longDay(row.date)}</p>
            </div>
            <p
              className={cn(
                "shrink-0 text-[15px] font-medium tabular-nums",
                row.kind === "credit" ? "text-emerald-700" : "text-slate-900",
              )}
            >
              {row.kind === "credit" ? "+" : ""}
              {plainAmount(row.amount, currency)}
            </p>
          </li>
        ))}
      </ul>
    )}
    {problem !== null && (
      <p
        ref={problemRef}
        tabIndex={-1}
        role="alert"
        className="mx-4 my-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 outline-none focus-visible:ring-2 focus-visible:ring-rose-700"
      >
        {problem}
      </p>
    )}
    {unreadTitle !== null && (
      <div className="flex gap-2.5 border-t border-amber-200 bg-amber-50 px-4 pt-3 pb-3.5">
        <WarningCircleIcon
          size={18}
          weight="fill"
          className="mt-px shrink-0 text-amber-700"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-amber-900">{unreadTitle}</p>
          <p className="text-sm leading-snug text-amber-800">{unreadReasons.join(" ")}</p>
          {onShowAllUnread !== null && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={onShowAllUnread}
              className="-ml-1 flex min-h-11 items-center rounded-lg px-1 text-sm font-medium text-amber-900 underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-amber-900"
            >
              Show all {unreadTotal}
            </button>
          )}
        </div>
      </div>
    )}
  </section>
);

type MappingFieldRowProps = {
  label: string;
  value: string;
  sample: string | null;
  onPress: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
};

export const MappingFieldRow = ({
  label,
  value,
  sample,
  onPress,
  buttonRef,
}: MappingFieldRowProps): ReactElement => (
  <button
    ref={buttonRef}
    type="button"
    aria-haspopup="dialog"
    onClick={onPress}
    className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-inset active:bg-slate-50"
  >
    <span className="w-[6.5rem] shrink-0 text-[15px] text-slate-600">{label}</span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[15px] font-medium text-slate-900">{value}</span>
      {sample !== null && (
        <span className="block truncate text-[13px] text-slate-500">{sample}</span>
      )}
    </span>
    <CaretRightIcon size={16} className="shrink-0 text-slate-400" aria-hidden="true" />
  </button>
);

export type PickerOption = {
  value: string;
  title: string;
  lines: readonly string[];
  note: string | null;
};

type OptionListProps = {
  label: string;
  options: readonly PickerOption[];
  value: string;
  onChange: (value: string) => void;
  mono?: boolean;
};

export const OptionList = ({
  label,
  options,
  value,
  onChange,
  mono = false,
}: OptionListProps): ReactElement => {
  const [browsing, setBrowsing] = useState(value);
  const hintId = useId();
  return (
    <>
      <span id={hintId} className="sr-only">
        Tap an option, or use the arrow keys and press Enter.
      </span>
      <RadioGroup.Root
        aria-label={label}
        aria-describedby={hintId}
        value={browsing}
        onValueChange={setBrowsing}
        className="divide-y divide-slate-100"
      >
        {options.map((o) => (
          <RadioGroup.Item
            key={o.value}
            value={o.value}
            onClick={(e) => {
              if (e.detail > 0) onChange(o.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") onChange(o.value);
            }}
            className="group flex min-h-14 w-full items-center gap-3 px-5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-inset active:bg-slate-50"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-slate-900">{o.title}</span>
              {o.lines.map((line) => (
                <span
                  key={line}
                  className={cn(
                    "block text-[13px] text-slate-500",
                    mono ? "line-clamp-2 font-mono break-all" : "truncate",
                  )}
                >
                  {line}
                </span>
              ))}
              {o.note !== null && (
                <span className="block text-[13px] font-medium text-slate-600">{o.note}</span>
              )}
            </span>
            <span
              aria-hidden="true"
              className="size-5 shrink-0 rounded-full border-[1.5px] border-slate-500 group-data-[state=checked]:border-[6px] group-data-[state=checked]:border-slate-900"
            />
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </>
  );
};

export type ChipOption = { value: string; label: string };

type ChipChoiceProps = {
  labelledBy: string;
  options: readonly ChipOption[];
  value: string;
  onChange: (value: string) => void;
};

export const ChipChoice = ({
  labelledBy,
  options,
  value,
  onChange,
}: ChipChoiceProps): ReactElement => (
  <RadioGroup.Root
    aria-labelledby={labelledBy}
    value={value}
    onValueChange={onChange}
    className="mt-2 flex flex-wrap gap-2"
  >
    {options.map((o) => (
      <RadioGroup.Item
        key={o.value}
        value={o.value}
        className={cn(chipOptionClass, "px-4 tabular-nums")}
      >
        {o.label}
      </RadioGroup.Item>
    ))}
  </RadioGroup.Root>
);

export const UnreadLineList = ({ lines }: { lines: readonly UnreadLine[] }): ReactElement => (
  <ul className="divide-y divide-slate-100">
    {lines.map((u) => (
      <li key={u.line} className="px-5 py-2.5">
        <p className="text-[13px] font-medium text-slate-600">Line {u.line}</p>
        <p className="font-mono text-[13px] break-all text-slate-900">{u.text || "(blank)"}</p>
      </li>
    ))}
  </ul>
);
