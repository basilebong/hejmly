import type { DetailTitleProps } from "@hejmly/app-todo/ui";
import { type ReactElement, type ReactNode, type RefObject, useRef } from "react";
import { DRAWER_HEIGHT } from "@/components/FormDrawer";
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";

type DetailDrawerProps = {
  open: boolean;
  description: string;
  onClose: () => void;
  onClosed: () => void;
  children: (title: {
    ref: RefObject<HTMLHeadingElement | null>;
    render: (props: DetailTitleProps) => ReactElement;
  }) => ReactNode;
};

const renderTitle = ({ className, children, ref }: DetailTitleProps): ReactElement => (
  <ResponsiveDialogTitle ref={ref} tabIndex={-1} className={className}>
    {children}
  </ResponsiveDialogTitle>
);

export const DetailDrawer = ({
  open,
  description,
  onClose,
  onClosed,
  children,
}: DetailDrawerProps): ReactElement => {
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <ResponsiveDialogContent
        drawerClassName={DRAWER_HEIGHT}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          titleRef.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onClosed();
        }}
      >
        <ResponsiveDialogDescription className="sr-only">{description}</ResponsiveDialogDescription>
        <div className="flex min-h-0 flex-1 flex-col pt-3">
          {open && children({ ref: titleRef, render: renderTitle })}
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
};
