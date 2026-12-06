import { type Icon, SquaresFourIcon } from "@phosphor-icons/react";

import { APP_CATALOG, type AppEntry, type AppRoute } from "@/features/apps/catalog";

export type NavTab = "grocery" | "recipes" | "todo" | "apps";

export type NavDestination = "grocery" | "recipes" | "todo" | "expenses" | "apps" | "me";

export type SideNavId = Exclude<NavDestination, "apps">;

export type NavEntry = {
  id: string;
  to: AppRoute | "/apps";
  label: string;
  icon: Icon;
};

const ACCOUNT_ID = "me";

const liveEntry = (entry: AppEntry): NavEntry[] =>
  entry.status.kind === "live"
    ? [{ id: entry.id, to: entry.status.to, label: entry.name, icon: entry.icon }]
    : [];

export const navEntries = (catalog: readonly AppEntry[], ids: readonly string[]): NavEntry[] =>
  ids.flatMap((id) => {
    const entry = catalog.find((candidate) => candidate.id === id);
    return entry === undefined ? [] : liveEntry(entry);
  });

export const sideNav = (
  catalog: readonly AppEntry[],
): { primary: NavEntry[]; account: NavEntry[] } => ({
  primary: catalog.filter((entry) => entry.id !== ACCOUNT_ID).flatMap(liveEntry),
  account: navEntries(catalog, [ACCOUNT_ID]),
});

export const SIDE_NAV = sideNav(APP_CATALOG);

export const BOTTOM_NAV: readonly NavEntry[] = [
  ...navEntries(APP_CATALOG, ["grocery", "recipes", "todo"]),
  { id: "apps", to: "/apps", label: "Apps", icon: SquaresFourIcon },
];

export const BOTTOM_TAB: Record<NavDestination, NavTab> = {
  grocery: "grocery",
  recipes: "recipes",
  todo: "todo",
  expenses: "apps",
  apps: "apps",
  me: "apps",
};

export const sideNavCurrent = (destination: NavDestination): SideNavId | null =>
  destination === "apps" ? null : destination;
