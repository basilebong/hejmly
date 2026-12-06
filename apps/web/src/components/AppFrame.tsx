import { TimerBar } from "@hejmly/app-recipes/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import { BottomNav } from "@/components/BottomNav";
import {
  BOTTOM_TAB,
  type NavDestination,
  type NavEntry,
  SIDE_NAV,
  type SideNavId,
  sideNavCurrent,
} from "@/components/nav";
import { Wordmark } from "@/features/auth/atoms/Wordmark";
import { cn } from "@/lib/cn";

type FrameProps = {
  className?: string | undefined;
  children: ReactNode;
};

const SideNavLink = ({
  entry,
  current,
}: {
  entry: NavEntry;
  current: SideNavId | null;
}): ReactElement => {
  const { id, to, label, icon: Icon } = entry;
  const on = id === current;
  return (
    <Link
      to={to}
      aria-current={on ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] transition",
        on
          ? "bg-slate-100 font-medium text-slate-900"
          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
      )}
    >
      <Icon size={20} weight={on ? "fill" : "regular"} />
      {label}
    </Link>
  );
};

const SideNav = ({ current }: { current: SideNavId | null }): ReactElement => (
  <nav
    aria-label="Primary"
    className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white px-3 pt-[max(env(safe-area-inset-top),1.25rem)] pb-[max(env(safe-area-inset-bottom),1rem)] lg:flex"
  >
    <div className="px-3 pb-6">
      <Wordmark size="sm" />
    </div>
    <ul className="flex flex-col gap-1">
      {SIDE_NAV.primary.map((entry) => (
        <li key={entry.id}>
          <SideNavLink entry={entry} current={current} />
        </li>
      ))}
    </ul>
    <ul className="mt-auto flex flex-col gap-1 border-t border-slate-100 pt-3">
      {SIDE_NAV.account.map((entry) => (
        <li key={entry.id}>
          <SideNavLink entry={entry} current={current} />
        </li>
      ))}
    </ul>
  </nav>
);

const Column = ({ children }: { children: ReactNode }): ReactElement => (
  <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col sm:border-x sm:border-slate-200">
    {children}
  </div>
);

const Main = ({ className, children }: FrameProps): ReactElement => (
  <main
    className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50", className)}
  >
    {children}
  </main>
);

export const AppFrame = ({
  destination,
  className,
  children,
}: FrameProps & { destination: NavDestination }): ReactElement => (
  <div className="flex h-dvh">
    <SideNav current={sideNavCurrent(destination)} />
    <Column>
      <Main className={className}>{children}</Main>
      <div className="shrink-0 bg-white pb-[env(safe-area-inset-bottom)]">
        <BottomNav active={BOTTOM_TAB[destination]} className="lg:hidden" />
        <TimerBar />
      </div>
    </Column>
  </div>
);

export const FocusFrame = ({ className, children }: FrameProps): ReactElement => (
  <div className="flex h-dvh">
    <div aria-hidden="true" className="hidden w-60 shrink-0 lg:block" />
    <Column>
      <Main className={className}>{children}</Main>
    </Column>
  </div>
);
