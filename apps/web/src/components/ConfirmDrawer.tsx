import { type ReactElement, useRef } from "react";
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";
import { cn } from "@/lib/cn";

type ConfirmDrawerProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: "danger" | "neutral";
  onConfirm: () => void;
  onClose: () => void;
  onClosed?: () => void;
};

export const ConfirmDrawer = ({
  open,
  title,
  description,
  confirmLabel,
  tone = "danger",
  onConfirm,
  onClose,
  onClosed,
}: ConfirmDrawerProps): ReactElement => {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <ResponsiveDialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (onClosed === undefined) return;
          e.preventDefault();
          onClosed();
        }}
      >
        <ResponsiveDialogTitle className="px-5 pt-2 text-lg font-semibold text-slate-900">
          {title}
        </ResponsiveDialogTitle>
        <ResponsiveDialogDescription className="px-5 pt-1 text-sm text-slate-600">
          {description}
        </ResponsiveDialogDescription>
        <div className="flex flex-col gap-2.5 px-5 pt-5 pb-[max(env(safe-area-inset-bottom),1rem)]">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-slate-100 text-base font-medium text-slate-900 transition active:scale-[0.98]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={cn(
              "flex min-h-12 w-full items-center justify-center rounded-2xl text-base font-medium text-white transition active:scale-[0.98]",
              tone === "danger" ? "bg-rose-600" : "bg-slate-900",
            )}
          >
            {confirmLabel}
          </button>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
};
