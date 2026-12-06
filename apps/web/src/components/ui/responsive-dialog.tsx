import { type ComponentProps, createContext, type ReactNode, useContext } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { SM_UP, useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import { preventAutoFocusAfter } from "@/lib/open-auto-focus";

type Surface = "drawer" | "dialog";

const SurfaceContext = createContext<Surface>("drawer");

type ResponsiveDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
};

function ResponsiveDialog({ open, onOpenChange, children }: ResponsiveDialogProps) {
  const surface: Surface = useMediaQuery(SM_UP) ? "dialog" : "drawer";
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
  if (surface === "drawer") {
    return (
      <DrawerContent
        className={cn("rounded-t-3xl bg-white", drawerClassName, className)}
        onOpenAutoFocus={onOpenAutoFocus}
        {...props}
      />
    );
  }
  return (
    <DialogContent
      className={cn("pt-6", className)}
      // Vaul's Drawer.Content always prevents Radix's open auto-focus unless the Root sets
      // `autoFocus` (vaul 1.1.2, dist/index.mjs Content.onOpenAutoFocus). Doing the same here
      // makes focus start in the same place on both surfaces.
      onOpenAutoFocus={preventAutoFocusAfter(onOpenAutoFocus)}
      {...props}
    />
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
