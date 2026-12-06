import { type ComponentProps, createContext, type ReactNode, useContext, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { SM_UP, useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import { nextSurface, type Surface, type SurfaceState } from "@/lib/dialog-surface";
import { focusInsideOnOpen } from "@/lib/open-auto-focus";

const SurfaceContext = createContext<Surface>("drawer");

type ResponsiveDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
};

function ResponsiveDialog({ open, onOpenChange, children }: ResponsiveDialogProps) {
  const smUp = useMediaQuery(SM_UP);
  const [shown, setShown] = useState<SurfaceState>(() =>
    nextSurface({ surface: "drawer", open: false }, open, smUp),
  );
  const next = nextSurface(shown, open, smUp);
  if (next.surface !== shown.surface || next.open !== shown.open) setShown(next);
  const surface = next.surface;
  return (
    <SurfaceContext value={surface}>
      {surface === "dialog" ? (
        <Dialog open={open} onOpenChange={onOpenChange}>
          {children}
        </Dialog>
      ) : (
        <Drawer open={open} onOpenChange={onOpenChange}>
          {children}
        </Drawer>
      )}
    </SurfaceContext>
  );
}

const contentOf = (event: Event): HTMLElement | null =>
  event.currentTarget instanceof HTMLElement ? event.currentTarget : null;

type ResponsiveDialogContentProps = ComponentProps<typeof DialogContent> & {
  drawerClassName?: string;
};

function ResponsiveDialogContent({
  className,
  drawerClassName,
  onOpenAutoFocus,
  ...props
}: ResponsiveDialogContentProps) {
  const surface = useContext(SurfaceContext);
  // Vaul's Drawer.Content always prevents Radix's open auto-focus unless the Root sets
  // `autoFocus` (vaul 1.1.2, dist/index.mjs Content.onOpenAutoFocus); the Dialog does the same
  // so focus starts in the same place on both surfaces. With the default prevented, Radix's
  // FocusScope never moves focus in, and its trap then has nothing to return to, so Tab walks
  // the page behind (@radix-ui/react-focus-scope 1.3.1, dist/index.mjs:52-58). The content is
  // the FocusScope container, which carries tabIndex -1 (same file, :147), so it can take focus.
  const openAutoFocus = focusInsideOnOpen(onOpenAutoFocus, contentOf);
  if (surface === "drawer") {
    return (
      <DrawerContent
        className={cn("rounded-t-3xl bg-white outline-none", drawerClassName, className)}
        onOpenAutoFocus={openAutoFocus}
        {...props}
      />
    );
  }
  return (
    <DialogContent className={cn("pt-6", className)} onOpenAutoFocus={openAutoFocus} {...props} />
  );
}

function ResponsiveDialogTitle(props: ComponentProps<typeof DialogTitle>) {
  return useContext(SurfaceContext) === "dialog" ? (
    <DialogTitle {...props} />
  ) : (
    <DrawerTitle {...props} />
  );
}

function ResponsiveDialogDescription(props: ComponentProps<typeof DialogDescription>) {
  return useContext(SurfaceContext) === "dialog" ? (
    <DialogDescription {...props} />
  ) : (
    <DrawerDescription {...props} />
  );
}

export {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
};
