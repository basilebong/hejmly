import { describe, expect, test } from "bun:test";
import { BasketIcon, NoteIcon } from "@phosphor-icons/react";

import { APP_CATALOG, type AppEntry } from "@/features/apps/catalog";
import { BOTTOM_TAB, SIDE_NAV, sideNavCurrent, sideNavEntries } from "./nav.ts";

describe("BOTTOM_TAB", () => {
  test("apps reached from the catalog light up the Apps tab", () => {
    expect(BOTTOM_TAB.expenses).toBe("apps");
    expect(BOTTOM_TAB.me).toBe("apps");
    expect(BOTTOM_TAB.apps).toBe("apps");
  });

  test("the tab apps light up their own tab", () => {
    expect(BOTTOM_TAB.grocery).toBe("grocery");
    expect(BOTTOM_TAB.recipes).toBe("recipes");
    expect(BOTTOM_TAB.todo).toBe("todo");
  });
});

describe("SIDE_NAV", () => {
  test("lists every live app directly, in catalog wording, with Me apart as the account", () => {
    expect(SIDE_NAV.primary.map(({ id, to, label }) => ({ id, to, label }))).toEqual([
      { id: "grocery", to: "/grocery", label: "Grocery" },
      { id: "recipes", to: "/recipes", label: "Recipes" },
      { id: "todo", to: "/todo", label: "Todo" },
      { id: "expenses", to: "/expenses", label: "Expenses" },
    ]);
    expect(SIDE_NAV.account.map(({ id, to, label }) => ({ id, to, label }))).toEqual([
      { id: "me", to: "/me", label: "Me" },
    ]);
  });

  test("uses the catalog's icons", () => {
    const icons = new Map(APP_CATALOG.map((entry) => [entry.id, entry.icon]));
    for (const entry of [...SIDE_NAV.primary, ...SIDE_NAV.account]) {
      expect(icons.get(entry.id)).toBe(entry.icon);
    }
  });
});

describe("sideNavEntries", () => {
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
    expect(sideNavEntries(catalog, ["grocery", "recipes", "todo"])).toEqual([
      { id: "todo", to: "/todo", label: "Tasks", icon: NoteIcon },
    ]);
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
