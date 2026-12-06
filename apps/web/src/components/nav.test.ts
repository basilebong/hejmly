import { describe, expect, test } from "bun:test";
import { BasketIcon, NoteIcon, SquaresFourIcon, UserIcon } from "@phosphor-icons/react";

import { APP_CATALOG, type AppEntry } from "@/features/apps/catalog";
import {
  BOTTOM_NAV,
  BOTTOM_TAB,
  type NavDestination,
  type NavEntry,
  navEntries,
  SIDE_NAV,
  sideNav,
  sideNavCurrent,
} from "./nav.ts";

const DESTINATIONS: readonly NavDestination[] = [
  "grocery",
  "recipes",
  "todo",
  "expenses",
  "apps",
  "me",
];

const catalogEntry = (id: string): NavEntry[] =>
  APP_CATALOG.flatMap((entry) =>
    entry.id === id && entry.status.kind === "live"
      ? [{ id, to: entry.status.to, label: entry.name, icon: entry.icon }]
      : [],
  );

describe("SIDE_NAV", () => {
  test("lists every live catalog app except Me, in catalog order", () => {
    const live = APP_CATALOG.filter((entry) => entry.status.kind === "live" && entry.id !== "me");
    expect(SIDE_NAV.primary).toEqual(live.flatMap((entry) => catalogEntry(entry.id)));
  });

  test("pins Me apart as the account entry", () => {
    expect(SIDE_NAV.account.map(({ id, to }) => ({ id, to }))).toEqual([{ id: "me", to: "/me" }]);
  });
});

describe("sideNav", () => {
  test("picks up an app as soon as it goes live, and leaves out the ones still to come", () => {
    const catalog: readonly AppEntry[] = [
      { id: "grocery", name: "Grocery", note: "", icon: BasketIcon, status: { kind: "soon" } },
      { id: "me", name: "Me", note: "", icon: UserIcon, status: { kind: "live", to: "/me" } },
      {
        id: "notes",
        name: "Notes",
        note: "",
        icon: NoteIcon,
        status: { kind: "live", to: "/todo" },
      },
    ];
    expect(sideNav(catalog)).toEqual({
      primary: [{ id: "notes", to: "/todo", label: "Notes", icon: NoteIcon }],
      account: [{ id: "me", to: "/me", label: "Me", icon: UserIcon }],
    });
  });
});

describe("navEntries", () => {
  test("skips apps that are missing or not live yet", () => {
    const catalog: readonly AppEntry[] = [
      { id: "grocery", name: "Groceries", note: "", icon: BasketIcon, status: { kind: "soon" } },
      {
        id: "todo",
        name: "Tasks",
        note: "",
        icon: NoteIcon,
        status: { kind: "live", to: "/todo" },
      },
    ];
    expect(navEntries(catalog, ["grocery", "recipes", "todo"])).toEqual([
      { id: "todo", to: "/todo", label: "Tasks", icon: NoteIcon },
    ]);
  });
});

describe("BOTTOM_NAV", () => {
  test("takes Grocery, Recipes and Todo from the catalog, then the Apps catalog itself", () => {
    expect(BOTTOM_NAV).toEqual([
      ...catalogEntry("grocery"),
      ...catalogEntry("recipes"),
      ...catalogEntry("todo"),
      { id: "apps", to: "/apps", label: "Apps", icon: SquaresFourIcon },
    ]);
    expect(BOTTOM_NAV).toHaveLength(4);
  });
});

describe("BOTTOM_TAB", () => {
  test("every destination lights up a tab the bottom bar actually shows", () => {
    const tabs = new Set(BOTTOM_NAV.map((entry) => entry.id));
    for (const destination of DESTINATIONS) {
      expect(tabs.has(BOTTOM_TAB[destination])).toBe(true);
    }
  });

  test("a destination with its own tab lights it up; the rest light up Apps", () => {
    const tabs = new Set(BOTTOM_NAV.map((entry) => entry.id));
    for (const destination of DESTINATIONS) {
      const expected: string = tabs.has(destination) ? destination : "apps";
      expect<string>(BOTTOM_TAB[destination]).toBe(expected);
    }
  });
});

describe("sideNavCurrent", () => {
  test("highlights the destination's own entry", () => {
    expect(sideNavCurrent("expenses")).toBe("expenses");
    expect(sideNavCurrent("me")).toBe("me");
  });

  test("highlights nothing on the Apps catalog, which has no entry", () => {
    expect(sideNavCurrent("apps")).toBeNull();
  });
});
