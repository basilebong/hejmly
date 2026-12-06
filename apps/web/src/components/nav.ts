import type { Icon } from "@phosphor-icons/react";

import { APP_CATALOG, type AppEntry, type AppRoute } from "@/features/apps/catalog";

export type NavTab = "grocery" | "recipes" | "todo" | "apps";

export type NavDestination = "grocery" | "recipes" | "todo" | "expenses" | "apps" | "me";

export type SideNavId = Exclude<NavDestination, "apps">;

export type SideNavEntry = {
  id: SideNavId;
  to: AppRoute;
  label: string;
  icon: Icon;
};

export const BOTTOM_TAB: Record<NavDestination, NavTab> = {
  grocery: "grocery",
  recipes: "recipes",
  todo: "todo",
  expenses: "apps",
  apps: "apps",
  me: "apps",
};

export const sideNavEntries = (
  catalog: readonly AppEntry[],
  ids: readonly SideNavId[],
): SideNavEntry[] =>
  ids.flatMap((id) => {
    const entry = catalog.find((candidate) => candidate.id === id);
    if (entry === undefined || entry.status.kind !== "live") return [];
    return [{ id, to: entry.status.to, label: entry.name, icon: entry.icon }];
  });

export const SIDE_NAV = {
  primary: sideNavEntries(APP_CATALOG, ["grocery", "recipes", "todo", "expenses"]),
  account: sideNavEntries(APP_CATALOG, ["me"]),
} as const;

export const sideNavCurrent = (destination: NavDestination): SideNavId | null =>
  destination === "apps" ? null : destination;
