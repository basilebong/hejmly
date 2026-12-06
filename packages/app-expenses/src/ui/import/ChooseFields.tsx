import type { UserId } from "@hejmly/core/shared";
import { FileCsvIcon, FileXIcon } from "@phosphor-icons/react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import type { ReactElement, Ref } from "react";
import { fileSizeLabel, MAX_CSV_BYTES, type Partner } from "../../shared/index.ts";
import { Avatar } from "../Avatar.tsx";
import { chipOptionClass, fieldLabelClass } from "../classes.ts";
import { cn } from "../cn.ts";

export type StatementFileView =
  | { kind: "empty" }
  | { kind: "reading"; name: string }
  | { kind: "chosen"; name: string; detail: string };

type StatementFileFieldProps = {
  inputId: string;
  view: StatementFileView;
  error: string | null;
  onFile: (file: File) => void;
  inputRef?: Ref<HTMLInputElement>;
};

const ACCEPT = ".csv,text/csv,text/plain";

export const StatementFileField = ({
  inputId,
  view,
  error,
  onFile,
  inputRef,
}: StatementFileFieldProps): ReactElement => {
  const labelId = `${inputId}-label`;
  const errorId = `${inputId}-error`;
  const input = (
    <input
      ref={inputRef}
      id={inputId}
      type="file"
      accept={ACCEPT}
      inputMode="none"
      autoComplete="off"
      autoCapitalize="off"
      aria-labelledby={labelId}
      aria-describedby={error === null ? undefined : errorId}
      aria-invalid={error === null ? undefined : true}
      className="peer sr-only"
      onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file !== undefined) onFile(file);
      }}
    />
  );
  const border = error === null ? "border-slate-300" : "border-rose-300";
  return (
    <div>
      <p id={labelId} className={fieldLabelClass}>
        Bank statement (CSV)
      </p>
      {input}
      {view.kind === "empty" ? (
        <label
          htmlFor={inputId}
          className={cn(
            "mt-1.5 flex min-h-24 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-[1.5px] border-dashed bg-white px-4 text-center peer-focus-visible:ring-2 peer-focus-visible:ring-slate-900",
            border,
          )}
        >
          <FileCsvIcon size={28} weight="duotone" className="text-slate-500" aria-hidden="true" />
          <span className="text-base font-medium text-slate-900">Choose a CSV file</span>
          <span className="text-[13px] text-slate-600">
            Export it from your banking app. Up to {fileSizeLabel(MAX_CSV_BYTES)}.
          </span>
        </label>
      ) : (
        <div
          className={cn(
            "mt-1.5 flex items-center gap-3 rounded-2xl border-[1.5px] bg-white py-2 pr-2 pl-4 peer-focus-visible:ring-2 peer-focus-visible:ring-slate-900",
            border,
          )}
        >
          <FileCsvIcon
            size={28}
            weight="duotone"
            className="shrink-0 text-slate-500"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p title={view.name} className="truncate text-[15px] font-medium text-slate-900">
              {view.name}
            </p>
            <p className="text-[13px] text-slate-500 tabular-nums">
              {view.kind === "reading" ? "Reading…" : view.detail}
            </p>
          </div>
          <label
            htmlFor={inputId}
            className="flex min-h-11 shrink-0 cursor-pointer items-center rounded-xl px-2 text-[15px] font-medium text-slate-900 underline decoration-slate-400 underline-offset-4"
          >
            Change
          </label>
        </div>
      )}
      {error !== null && (
        <p
          id={errorId}
          role="alert"
          className="mt-2 flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
        >
          <FileXIcon size={18} weight="fill" className="mt-px shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
};

type StatementOwnerPickerProps = {
  labelledBy: string;
  me: Partner;
  partner: Partner;
  value: UserId | null;
  onChange: (owner: UserId) => void;
  error: string | null;
  errorId: string;
  groupRef?: Ref<HTMLDivElement>;
};

export const StatementOwnerPicker = ({
  labelledBy,
  me,
  partner,
  value,
  onChange,
  error,
  errorId,
  groupRef,
}: StatementOwnerPickerProps): ReactElement => (
  <div>
    <RadioGroup.Root
      ref={groupRef}
      aria-labelledby={labelledBy}
      aria-describedby={error === null ? undefined : errorId}
      aria-invalid={error === null ? undefined : true}
      value={value ?? ""}
      onValueChange={(next) => {
        const picked = [me, partner].find((p) => p.id === next);
        if (picked !== undefined) onChange(picked.id);
      }}
      className="mt-1.5 flex flex-wrap gap-2"
    >
      <RadioGroup.Item value={me.id} className={chipOptionClass}>
        <Avatar person={me} size={28} decorative />
        Mine
      </RadioGroup.Item>
      <RadioGroup.Item value={partner.id} className={chipOptionClass}>
        <Avatar person={partner} size={28} decorative />
        {partner.name}'s
      </RadioGroup.Item>
    </RadioGroup.Root>
    {error !== null ? (
      <p id={errorId} role="alert" className="mt-2 text-sm text-rose-700">
        {error}
      </p>
    ) : (
      value !== null && (
        <p className="mt-2 text-[13px] text-slate-600">
          {value === me.id
            ? "You'll be the payer of every row you import."
            : `${partner.name} will be the payer of every row you import.`}
        </p>
      )
    )}
  </div>
);
