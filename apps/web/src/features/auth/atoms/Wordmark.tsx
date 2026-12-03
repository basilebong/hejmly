import { HouseLineIcon } from "@phosphor-icons/react";

import { cn } from "@/lib/cn";

type WordmarkProps = {
  size?: "lg" | "sm";
};

export const Wordmark = ({ size = "lg" }: WordmarkProps): React.ReactElement => (
  <div className="flex items-center gap-2.5">
    <div className="grid size-9 place-items-center rounded-[10px] bg-slate-900">
      <HouseLineIcon size={20} weight="fill" className="text-white" />
    </div>
    <span
      className={cn(
        "font-semibold tracking-tight text-slate-900",
        size === "lg" ? "text-[28px]" : "text-[20px]",
      )}
    >
      Hejmly
    </span>
  </div>
);
