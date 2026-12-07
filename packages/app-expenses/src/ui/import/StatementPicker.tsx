import { CheckIcon, LockSimpleIcon, MagnifyingGlassIcon, MinusIcon } from "@phosphor-icons/react";
import * as Checkbox from "@radix-ui/react-checkbox";
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import { memo, type ReactElement, useEffect, useRef, useState } from "react";
import {
  type Candidate,
  candidateNote,
  groupCheckState,
  type Month,
  type MonthGroup,
  type Picks,
  SPLITS,
  type Split,
  unselectableNote,
} from "../../shared/index.ts";
import { sectionLabelClass } from "../classes.ts";
import { cn } from "../cn.ts";
import { monthName, plainAmount, shortDay } from "../format.ts";

const checkboxRootClass =
  "group -my-2.5 -ml-2.5 flex size-11 shrink-0 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-slate-900";

const checkboxBoxClass =
  "grid size-6 place-items-center rounded-[6px] border-[1.5px] border-slate-500 bg-white group-data-[state=checked]:border-slate-900 group-data-[state=checked]:bg-slate-900 group-data-[state=indeterminate]:border-slate-900 group-data-[state=indeterminate]:bg-slate-900 group-disabled:border-slate-200 group-disabled:bg-slate-100";

const SquareCheck = ({
  checked,
  label,
  id,
  disabled = false,
  onChange,
  selectAll = false,
}: {
  checked: boolean | "indeterminate";
  label: string;
  id?: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  selectAll?: boolean;
}): ReactElement => (
  <Checkbox.Root
    id={id}
    checked={checked}
    disabled={disabled}
    aria-label={label}
    data-select-all={selectAll ? "" : undefined}
    onCheckedChange={(next) => onChange(next === true)}
    className={checkboxRootClass}
  >
    <span className={checkboxBoxClass}>
      <Checkbox.Indicator className="text-white">
        {checked === "indeterminate" ? (
          <MinusIcon size={14} weight="bold" />
        ) : (
          <CheckIcon size={14} weight="bold" />
        )}
      </Checkbox.Indicator>
    </span>
  </Checkbox.Root>
);

const splitItemClass =
  "relative flex h-8 min-w-[3.75rem] items-center justify-center rounded-lg px-2 text-[13px] font-medium text-slate-600 outline-none before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] focus-visible:ring-2 focus-visible:ring-slate-900 data-[state=on]:bg-white data-[state=on]:text-slate-900 data-[state=on]:shadow-sm data-[state=on]:ring-1 data-[state=on]:ring-slate-200";

export const SplitToggle = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Split;
  onChange: (split: Split) => void;
}): ReactElement => (
  <ToggleGroup.Root
    type="single"
    aria-label={label}
    value={value}
    onValueChange={(next) => {
      onChange(SPLITS.find((s) => s === next) ?? value);
    }}
    className="grid shrink-0 grid-cols-2 gap-2 rounded-[10px] bg-slate-100 p-0.5"
  >
    <ToggleGroup.Item value="equal" className={splitItemClass}>
      50/50
    </ToggleGroup.Item>
    <ToggleGroup.Item value="income" aria-label="By salary" className={splitItemClass}>
      Salary
    </ToggleGroup.Item>
  </ToggleGroup.Root>
);

type StatementRowProps = {
  candidate: Candidate;
  checked: boolean;
  split: Split;
  currency: string;
  onToggle: (candidate: Candidate, checked: boolean) => void;
  onSplit: (candidate: Candidate, split: Split) => void;
};

export const StatementRow = memo(function StatementRow({
  candidate,
  checked,
  split,
  currency,
  onToggle,
  onSplit,
}: StatementRowProps): ReactElement {
  const { row, fingerprint } = candidate;
  const id = `import-row-${fingerprint}`;
  const day = shortDay(row.date);
  const amount = plainAmount(row.amount, currency);
  const note = candidateNote(candidate, (m) => monthName(m, false));
  if (note !== null) {
    return (
      <li className="flex gap-3 bg-white px-5 py-3 md:grid md:grid-cols-[2.75rem_4.5rem_1fr_7rem_8rem] md:items-center">
        <span
          aria-hidden="true"
          className="-my-2.5 -ml-2.5 flex size-11 shrink-0 items-center justify-center"
        >
          <span className="grid size-6 place-items-center rounded-[6px] bg-slate-100 text-slate-500">
            {candidate.state.kind === "locked" ? (
              <LockSimpleIcon size={14} weight="bold" />
            ) : (
              <CheckIcon size={14} weight="bold" />
            )}
          </span>
        </span>
        <div className="min-w-0 flex-1 md:contents">
          <div className="flex items-start justify-between gap-3 md:contents">
            <p className="line-clamp-2 text-[15px] leading-snug text-slate-600 md:col-start-3 md:row-start-1">
              {row.description}
            </p>
            <p className="shrink-0 text-[15px] text-slate-600 tabular-nums md:col-start-4 md:row-start-1 md:text-right">
              {amount}
            </p>
          </div>
          <p className="mt-1.5 text-[13px] text-slate-500 md:col-start-2 md:row-start-1 md:mt-0">
            {day} · {note}
          </p>
        </div>
      </li>
    );
  }
  return (
    <li className="flex gap-3 bg-white px-5 py-3 md:grid md:grid-cols-[2.75rem_4.5rem_1fr_7rem_8rem] md:items-center">
      <SquareCheck
        id={id}
        checked={checked}
        label={`${row.description}, ${day}, ${amount}`}
        onChange={(next) => onToggle(candidate, next)}
      />
      <div className="min-w-0 flex-1 md:contents">
        <label
          htmlFor={id}
          className="flex cursor-pointer items-start justify-between gap-3 md:contents"
        >
          <span className="line-clamp-2 text-[15px] leading-snug font-medium text-slate-900 md:col-start-3 md:row-start-1">
            {row.description}
          </span>
          <span className="shrink-0 text-[15px] font-medium text-slate-900 tabular-nums md:col-start-4 md:row-start-1 md:text-right">
            {amount}
          </span>
        </label>
        <div className="mt-1.5 flex items-center justify-between gap-3 md:contents">
          <span className="text-[13px] text-slate-500 md:col-start-2 md:row-start-1">{day}</span>
          <span className="md:col-start-5 md:row-start-1 md:justify-self-end">
            <SplitToggle
              label={`Split for ${row.description}`}
              value={split}
              onChange={(next) => onSplit(candidate, next)}
            />
          </span>
        </div>
      </div>
    </li>
  );
});

type StatementPickerProps = {
  groups: readonly MonthGroup[];
  picks: Picks;
  defaultSplit: Split;
  currency: string;
  query: string;
  onQuery: (query: string) => void;
  onToggle: (candidate: Candidate, checked: boolean) => void;
  onSplit: (candidate: Candidate, split: Split) => void;
  onSelectGroup: (candidates: readonly Candidate[], checked: boolean) => void;
  busy: boolean;
};

const monthLabel = (month: Month, withYear: boolean): string => monthName(month, withYear);

export const StatementPicker = ({
  groups,
  picks,
  defaultSplit,
  currency,
  query,
  onQuery,
  onToggle,
  onSplit,
  onSelectGroup,
  busy,
}: StatementPickerProps): ReactElement => {
  const list = useRef<HTMLDivElement | null>(null);
  const chips = useRef<HTMLElement | null>(null);
  const [current, setCurrent] = useState<Month | null>(null);
  const years = new Set(groups.map((g) => g.month.slice(0, 4)));
  const chipYear = years.size > 1;
  const active = current ?? groups[0]?.month ?? null;

  const sectionOf = (month: Month): HTMLElement | null =>
    list.current?.querySelector<HTMLElement>(`section[data-month="${month}"]`) ?? null;

  const track = (): void => {
    const container = list.current;
    if (container === null) return;
    const top = container.getBoundingClientRect().top;
    let seen: string | null = null;
    for (const section of container.querySelectorAll<HTMLElement>("section[data-month]")) {
      if (section.getBoundingClientRect().top - top > 1) break;
      seen = section.getAttribute("data-month");
    }
    const match = groups.find((g) => g.month === seen)?.month ?? groups[0]?.month ?? null;
    setCurrent(match);
  };

  useEffect(() => {
    if (active === null) return;
    chips.current
      ?.querySelector<HTMLElement>(`[data-chip="${active}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  const jump = (month: Month): void => {
    const section = sectionOf(month);
    const container = list.current;
    if (section === null || container === null) return;
    container.scrollTop +=
      section.getBoundingClientRect().top - container.getBoundingClientRect().top;
    setCurrent(month);
    section.querySelector<HTMLElement>("[data-select-all]:not(:disabled)")?.focus({
      preventScroll: true,
    });
  };

  return (
    <>
      <div className="shrink-0 space-y-2 border-b border-slate-100 bg-white px-5 pb-3">
        <div className="space-y-2">
          <label className="relative block">
            <span className="sr-only">Search rows</span>
            <MagnifyingGlassIcon
              size={18}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-slate-500"
            />
            <input
              type="search"
              inputMode="search"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              placeholder="Search descriptions"
              value={query}
              onChange={(e) => onQuery(e.currentTarget.value)}
              className="flex min-h-11 w-full rounded-xl bg-slate-100 pr-3 pl-10 text-base text-slate-900 outline-none placeholder:text-slate-600 focus:ring-2 focus:ring-slate-900"
            />
          </label>
          {groups.length > 1 && (
            <nav
              ref={chips}
              aria-label="Jump to month"
              className="-mx-5 flex [scrollbar-width:none] gap-2 overflow-x-auto px-5"
            >
              {groups.map((g) => {
                const on = g.month === active;
                return (
                  <button
                    key={g.month}
                    type="button"
                    data-chip={g.month}
                    aria-current={on ? "true" : undefined}
                    onClick={() => jump(g.month)}
                    className={cn(
                      "flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[15px] transition outline-none focus-visible:ring-2 focus-visible:ring-slate-900",
                      on ? "border-slate-900 text-slate-900" : "border-slate-200 text-slate-600",
                    )}
                  >
                    {monthLabel(g.month, chipYear)}
                    <span className="text-slate-500 tabular-nums">{g.candidates.length}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </div>
      <div
        ref={list}
        onScroll={track}
        inert={busy}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div>
          {groups.length === 0 && (
            <p className="px-5 py-10 text-center text-sm text-slate-600">
              No rows match “{query.trim()}”.
            </p>
          )}
          {groups.map((g) => {
            const state = groupCheckState(g.candidates, picks.selected);
            const name = monthLabel(g.month, true);
            return (
              <section
                key={g.month}
                data-month={g.month}
                aria-label={name}
                className="[contain-intrinsic-size:auto_600px] [content-visibility:auto]"
              >
                <div className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-slate-100 bg-slate-50 px-5">
                  <SquareCheck
                    checked={state.checked}
                    disabled={state.selectable === 0}
                    label={`Select all in ${name}`}
                    onChange={(next) => onSelectGroup(g.candidates, next)}
                    selectAll
                  />
                  <h2 className={cn(sectionLabelClass, "flex-1")}>{name}</h2>
                  <p className="text-[13px] text-slate-500 tabular-nums">
                    {state.selectable === 0
                      ? unselectableNote(g.candidates)
                      : `${state.selected} of ${state.selectable}`}
                  </p>
                </div>
                <ul className="divide-y divide-slate-100">
                  {g.candidates.map((c) => (
                    <StatementRow
                      key={c.fingerprint}
                      candidate={c}
                      checked={picks.selected.has(c.fingerprint)}
                      split={picks.splits.get(c.fingerprint) ?? defaultSplit}
                      currency={currency}
                      onToggle={onToggle}
                      onSplit={onSplit}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
};

const SKELETON_ROWS = [
  { id: "a", bar: "62%" },
  { id: "b", bar: "48%" },
  { id: "c", bar: "70%" },
  { id: "d", bar: "54%" },
  { id: "e", bar: "66%" },
  { id: "f", bar: "44%" },
] as const;

const Pulse = ({ className, width }: { className: string; width?: string }): ReactElement => (
  <div
    className={cn("animate-pulse rounded bg-slate-100 motion-reduce:animate-none", className)}
    style={width === undefined ? undefined : { width }}
  />
);

export const StatementSkeleton = (): ReactElement => (
  <div role="status" aria-label="Reading the statement" className="min-h-0 flex-1 overflow-hidden">
    <div className="shrink-0 space-y-2 border-b border-slate-100 bg-white px-5 pb-3">
      <Pulse className="h-11 w-full rounded-xl" />
      <div className="flex gap-2">
        <Pulse className="h-11 w-32 rounded-full" />
        <Pulse className="h-11 w-32 rounded-full" />
      </div>
    </div>
    <div className="flex min-h-12 items-center gap-3 bg-slate-50 px-5">
      <Pulse className="size-6 rounded-[6px]" />
      <Pulse className="h-3 w-28" />
    </div>
    <div className="divide-y divide-slate-100 bg-white">
      {SKELETON_ROWS.map((row) => (
        <div key={row.id} className="flex gap-3 px-5 py-3">
          <Pulse className="size-6 shrink-0 rounded-[6px]" />
          <div className="flex-1">
            <div className="flex justify-between gap-3">
              <Pulse className="h-4" width={row.bar} />
              <Pulse className="h-4 w-14" />
            </div>
            <div className="mt-2.5 flex items-center justify-between">
              <Pulse className="h-3 w-12" />
              <Pulse className="h-8 w-[7.75rem] rounded-[10px]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  </div>
);
