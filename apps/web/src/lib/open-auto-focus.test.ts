import { describe, expect, test } from "bun:test";
import { preventAutoFocusAfter } from "./open-auto-focus.ts";

const autoFocusEvent = (): Event => new Event("focusScope.autoFocusOnMount", { cancelable: true });

describe("preventAutoFocusAfter", () => {
  test("runs the caller's handler, then blocks the default auto-focus", () => {
    const seen: boolean[] = [];
    const event = autoFocusEvent();
    preventAutoFocusAfter((e) => {
      seen.push(e.defaultPrevented);
    })(event);
    expect(seen).toEqual([false]);
    expect(event.defaultPrevented).toBe(true);
  });

  test("blocks the default auto-focus when there is no handler", () => {
    const event = autoFocusEvent();
    preventAutoFocusAfter(undefined)(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
