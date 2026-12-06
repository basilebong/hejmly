import type { ReactElement } from "react";
import type { Split } from "../shared/index.ts";
import { Segmented } from "./Segmented.tsx";

const OPTIONS = [
  { value: "equal", label: "50/50" },
  { value: "income", label: "By salary" },
] as const;

export const splitName = (split: Split): string => (split === "equal" ? "50/50" : "By salary");

export const SplitPicker = ({
  labelledBy,
  value,
  onChange,
}: {
  labelledBy: string;
  value: Split;
  onChange: (next: Split) => void;
}): ReactElement => (
  <Segmented labelledBy={labelledBy} options={OPTIONS} value={value} onChange={onChange} />
);
