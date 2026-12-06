import { PlusIcon } from "@phosphor-icons/react";
import type { ReactElement } from "react";

type FabProps = {
  onClick: () => void;
  label?: string;
};

export const Fab = ({ onClick, label = "Add item" }: FabProps): ReactElement => (
  <button
    type="button"
    onClick={onClick}
    className="absolute right-4 bottom-4 flex size-14 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg shadow-slate-900/25 transition active:scale-95"
    aria-label={label}
  >
    <PlusIcon size={22} weight="bold" />
  </button>
);
