import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { BOTTOM_NAV, type NavTab } from "@/components/nav";
import { cn } from "@/lib/cn";

type BottomNavProps = {
  active: NavTab;
  className?: string | undefined;
};

export const BottomNav = ({ active, className }: BottomNavProps): ReactElement => (
  <nav
    className={cn("flex h-20 items-stretch border-t border-slate-100", className)}
    aria-label="Primary"
  >
    {BOTTOM_NAV.map(({ id, to, icon: Icon, label }) => {
      const on = id === active;
      return (
        <Link
          key={id}
          to={to}
          aria-current={on ? "page" : undefined}
          className={cn(
            "flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5",
            on ? "text-slate-900" : "text-slate-400",
          )}
        >
          <Icon size={22} weight={on ? "fill" : "regular"} />
          <span className={cn("text-[11px]", on && "font-medium")}>{label}</span>
        </Link>
      );
    })}
  </nav>
);
