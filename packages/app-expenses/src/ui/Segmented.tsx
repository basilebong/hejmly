import * as RadioGroup from "@radix-ui/react-radio-group";
import type { ReactElement } from "react";

export type SegmentOption<T extends string> = { value: T; label: string };

type SegmentedProps<T extends string> = {
  labelledBy?: string;
  label?: string;
  options: readonly [SegmentOption<T>, SegmentOption<T>];
  value: T;
  onChange: (next: T) => void;
};

const itemClass =
  "flex min-h-11 items-center justify-center rounded-xl text-[15px] font-medium text-slate-600 outline-none transition focus-visible:ring-2 focus-visible:ring-slate-900 data-[state=checked]:bg-white data-[state=checked]:text-slate-900 data-[state=checked]:shadow-sm data-[state=checked]:ring-1 data-[state=checked]:ring-slate-200";

export const Segmented = <T extends string>({
  labelledBy,
  label,
  options,
  value,
  onChange,
}: SegmentedProps<T>): ReactElement => (
  <RadioGroup.Root
    aria-labelledby={labelledBy}
    aria-label={label}
    value={value}
    onValueChange={(next) => {
      const picked = options.find((o) => o.value === next);
      if (picked !== undefined) onChange(picked.value);
    }}
    className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1"
  >
    {options.map((o) => (
      <RadioGroup.Item key={o.value} value={o.value} className={itemClass}>
        {o.label}
      </RadioGroup.Item>
    ))}
  </RadioGroup.Root>
);
