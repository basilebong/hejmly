import { describe, expect, test } from "bun:test";
import { type MediaQuerySource, mediaQueryStore, SM_UP } from "./useMediaQuery.ts";

const fakeSource = (
  initial: boolean,
): MediaQuerySource & { set: (next: boolean) => void; listeners: Set<() => void> } => {
  const listeners = new Set<() => void>();
  const source = {
    matches: initial,
    listeners,
    addEventListener: (_type: "change", listener: () => void): void => {
      listeners.add(listener);
    },
    removeEventListener: (_type: "change", listener: () => void): void => {
      listeners.delete(listener);
    },
    set: (next: boolean): void => {
      source.matches = next;
      for (const listener of listeners) listener();
    },
  };
  return source;
};

describe("SM_UP", () => {
  test("is Tailwind's sm breakpoint, so the JS switch and the sm: classes flip together", async () => {
    const theme = await Bun.file(Bun.resolveSync("tailwindcss/theme.css", import.meta.dir)).text();
    const sm = /--breakpoint-sm:\s*([^;]+);/.exec(theme)?.[1];
    expect(sm).toBe("40rem");
    expect(SM_UP).toBe(`(min-width: ${sm})`);
  });

  test("is not overridden by the app theme", async () => {
    const styles = await Bun.file(new URL("../styles.css", import.meta.url)).text();
    expect(styles).not.toContain("--breakpoint-sm");
  });
});

describe("mediaQueryStore", () => {
  test("the snapshot is the query's current match", () => {
    const source = fakeSource(false);
    const store = mediaQueryStore(source);
    expect(store.getSnapshot()).toBe(false);
    source.set(true);
    expect(store.getSnapshot()).toBe(true);
  });

  test("subscribers hear every change until they unsubscribe", () => {
    const source = fakeSource(false);
    const store = mediaQueryStore(source);
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    source.set(true);
    source.set(false);
    expect(calls).toBe(2);
    unsubscribe();
    expect(source.listeners.size).toBe(0);
    source.set(true);
    expect(calls).toBe(2);
  });
});
