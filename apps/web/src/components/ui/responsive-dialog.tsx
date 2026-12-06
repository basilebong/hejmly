import {
  type AnimationEvent,
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { SM_UP, useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/cn";
import { nextSurface, type Surface, type SurfaceState } from "@/lib/dialog-surface";
import { focusInsideOnOpen } from "@/lib/open-auto-focus";
import {
  type FieldFocus,
  fieldFocusOnAnimationEnd,
  fieldFocusOnOpen,
  IDLE_FIELD_FOCUS,
} from "@/lib/open-field-focus";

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

const focusField = (content: HTMLElement): void => {
  const field = content.querySelector("[data-autofocus]");
  if (!(field instanceof HTMLElement)) return;
  field.focus();
  const selectAll = field.getAttribute("data-autofocus") === "select";
  if (selectAll && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) {
    field.select();
  }
};

const runningAnimations = (content: HTMLElement): string[] =>
  content
    .getAnimations()
    .flatMap((animation) =>
      animation instanceof CSSAnimation && animation.playState === "running"
        ? [animation.animationName]
        : [],
    );

type ResponsiveDialogContentProps = ComponentProps<typeof DialogContent> & {
  drawerClassName?: string;
};

function ResponsiveDialogContent({
  className,
  drawerClassName,
  onOpenAutoFocus,
  onAnimationEnd,
  ...props
}: ResponsiveDialogContentProps) {
  const surface = useContext(SurfaceContext);
  const fieldFocus = useRef<FieldFocus<Element>>(IDLE_FIELD_FOCUS);
  // Vaul's Drawer.Content always prevents Radix's open auto-focus unless the Root sets
  // `autoFocus` (vaul 1.1.2, dist/index.mjs Content.onOpenAutoFocus); the Dialog does the same
  // so focus starts in the same place on both surfaces. With the default prevented, Radix's
  // FocusScope never moves focus in, and its trap then has nothing to return to, so Tab walks
  // the page behind (@radix-ui/react-focus-scope 1.3.1, dist/index.mjs:52-58). The content is
  // the FocusScope container, which carries tabIndex -1 (same file, :147), so it can take focus.
  //
  // A `[data-autofocus]` field is focused only once the drawer has finished sliding in. Focusing
  // it earlier opens the Android keyboard mid-slide, and vaul's keyboard handler then sizes a
  // drawer taller than 80% of the screen from its half-way `top` and never recovers (vaul 1.1.2,
  // dist/index.mjs:1125-1150).
  const openAutoFocus = (event: Event): void => {
    focusInsideOnOpen(onOpenAutoFocus, contentOf)(event);
    const content = contentOf(event);
    if (content === null) return;
    const step = fieldFocusOnOpen(
      surface,
      runningAnimations(content),
      content.ownerDocument.activeElement,
    );
    fieldFocus.current = step.state;
    if (step.focusNow) focusField(content);
  };
  const animationEnd = (event: AnimationEvent<HTMLDivElement>): void => {
    onAnimationEnd?.(event);
    const content = event.currentTarget;
    const step = fieldFocusOnAnimationEnd(fieldFocus.current, {
      animation: event.animationName,
      ownElement: event.target === content,
      focus: content.ownerDocument.activeElement,
    });
    fieldFocus.current = step.state;
    if (step.focusNow) focusField(content);
  };
  if (surface === "drawer") {
    return (
      <DrawerContent
        className={cn("rounded-t-3xl bg-white outline-none", drawerClassName, className)}
        onOpenAutoFocus={openAutoFocus}
        onAnimationEnd={animationEnd}
        {...props}
      />
    );
  }
  return (
    <DialogContent
      className={cn("pt-6", className)}
      onOpenAutoFocus={openAutoFocus}
      onAnimationEnd={animationEnd}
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
