import { ArrowLeftIcon, ArrowsClockwiseIcon, ShieldCheckIcon } from "@phosphor-icons/react";
import { type ReactElement, type ReactNode, type Ref, useEffect, useState } from "react";
import { iconButtonClass, primaryButtonClass } from "../classes.ts";
import { cn } from "../cn.ts";

const STEPS = [1, 2, 3] as const;

type ImportStepHeaderProps = {
  step: 1 | 2 | 3;
  title: string;
  subtitle: ReactNode;
  backLabel: string;
  onBack: () => void;
  onCancel: (() => void) | null;
  titleRef?: Ref<HTMLHeadingElement>;
};

export const ImportStepHeader = ({
  step,
  title,
  subtitle,
  backLabel,
  onBack,
  onCancel,
  titleRef,
}: ImportStepHeaderProps): ReactElement => (
  <header className="shrink-0 bg-white pt-[env(safe-area-inset-top)] pb-3">
    <div className="grid h-12 grid-cols-[1fr_auto_1fr] items-center px-2">
      <button type="button" aria-label={backLabel} onClick={onBack} className={iconButtonClass}>
        <ArrowLeftIcon size={18} weight="bold" />
      </button>
      <div aria-hidden="true" className="flex gap-1">
        {STEPS.map((n) => (
          <span
            key={n}
            className={cn("h-1 w-7 rounded-full", n <= step ? "bg-slate-900" : "bg-slate-200")}
          />
        ))}
      </div>
      {onCancel !== null && (
        <button
          type="button"
          onClick={onCancel}
          className="flex min-h-11 items-center justify-self-end rounded-full px-3 text-[15px] text-slate-600 transition outline-none focus-visible:ring-2 focus-visible:ring-slate-900 active:bg-slate-100"
        >
          Cancel
        </button>
      )}
    </div>
    <div className="px-5">
      <h1
        ref={titleRef}
        tabIndex={-1}
        className="text-[22px] leading-tight font-semibold tracking-tight text-slate-900 outline-none"
      >
        {title}
      </h1>
      <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
    </div>
  </header>
);

export const PrivacyNote = (): ReactElement => (
  <div className="flex gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
    <ShieldCheckIcon
      size={22}
      weight="fill"
      className="shrink-0 text-emerald-700"
      aria-hidden="true"
    />
    <div>
      <p className="text-[15px] font-semibold text-slate-900">Your file stays on this device</p>
      <p className="mt-0.5 text-sm leading-snug text-slate-700">
        Hejmly reads it right here. Only the rows you pick are sent, never the file itself.
      </p>
    </div>
  </div>
);

type ImportBarProps = {
  label: string;
  onPress: () => void;
  summary?: string | null;
  message?: string | null;
  inactive?: boolean;
  busy?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
};

export const ImportBar = ({
  label,
  onPress,
  summary = null,
  message = null,
  inactive = false,
  busy = false,
  buttonRef,
}: ImportBarProps): ReactElement => (
  <div className="shrink-0 border-t border-slate-100 bg-white px-5 pt-3 pb-[max(env(safe-area-inset-bottom),1rem)]">
    <div className="sm:mx-auto sm:max-w-xl md:flex md:max-w-3xl md:items-center md:justify-end md:gap-4">
      {message !== null && (
        <p role="alert" className="mb-2 text-center text-[13px] text-rose-700 md:mb-0">
          {message}
        </p>
      )}
      {summary !== null && message === null && (
        <p className="mb-2 text-center text-[13px] text-slate-600 tabular-nums md:mb-0">
          {summary}
        </p>
      )}
      <button
        ref={buttonRef}
        type="button"
        onClick={busy ? undefined : onPress}
        aria-disabled={inactive || busy ? true : undefined}
        className={cn(primaryButtonClass, "md:w-auto md:px-6", inactive && "opacity-50")}
      >
        {busy && (
          <ArrowsClockwiseIcon
            size={18}
            weight="bold"
            className="animate-spin motion-reduce:animate-none"
          />
        )}
        {label}
      </button>
    </div>
  </div>
);

const ANNOUNCE_DELAY_MS = 500;

export const LiveSummary = ({ text }: { text: string }): ReactElement => {
  const [spoken, setSpoken] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSpoken(text), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <p className="sr-only" aria-live="polite">
      {spoken}
    </p>
  );
};
