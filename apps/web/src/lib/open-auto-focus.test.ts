import { describe, expect, test } from "bun:test";
import { type FocusContainer, focusInsideOnOpen } from "./open-auto-focus.ts";

type FakeNode = { name: string };

const autoFocusEvent = (): Event => new Event("focusScope.autoFocusOnMount", { cancelable: true });

const fakeContainer = (
  inside: readonly FakeNode[],
  active: FakeNode | null,
): FocusContainer<FakeNode> & { focused: FakeNode[]; self: FakeNode } => {
  const self = { name: "content" };
  const focused: FakeNode[] = [];
  const document = { activeElement: active };
  return {
    self,
    focused,
    ownerDocument: document,
    contains: (node) => node === self || (node !== null && inside.includes(node)),
    focus: () => {
      focused.push(self);
      document.activeElement = self;
    },
  };
};

describe("focusInsideOnOpen", () => {
  test("runs the caller's handler before blocking the default auto-focus", () => {
    const seen: boolean[] = [];
    const event = autoFocusEvent();
    focusInsideOnOpen(
      (e) => {
        seen.push(e.defaultPrevented);
      },
      () => null,
    )(event);
    expect(seen).toEqual([false]);
    expect(event.defaultPrevented).toBe(true);
  });

  test("blocks the default auto-focus when there is no handler", () => {
    const event = autoFocusEvent();
    focusInsideOnOpen(undefined, () => null)(event);
    expect(event.defaultPrevented).toBe(true);
  });

  test("focuses the content itself when focus is still on the opener behind it", () => {
    const opener = { name: "opener" };
    const content = fakeContainer([], opener);
    focusInsideOnOpen(undefined, () => content)(autoFocusEvent());
    expect(content.focused).toEqual([content.self]);
  });

  test("leaves focus alone when the caller moved it inside the content", () => {
    const cancel = { name: "cancel" };
    const content = fakeContainer([cancel], { name: "opener" });
    focusInsideOnOpen(
      () => {
        content.ownerDocument.activeElement = cancel;
      },
      () => content,
    )(autoFocusEvent());
    expect(content.focused).toEqual([]);
    expect(content.ownerDocument.activeElement).toBe(cancel);
  });

  test("does nothing more when the event has no content element", () => {
    const event = autoFocusEvent();
    expect(() => focusInsideOnOpen(undefined, () => null)(event)).not.toThrow();
  });

  test("reads the content from the event it was given", () => {
    const content = fakeContainer([], null);
    const seen: Event[] = [];
    const event = autoFocusEvent();
    focusInsideOnOpen(undefined, (e) => {
      seen.push(e);
      return content;
    })(event);
    expect(seen).toEqual([event]);
    expect(content.focused).toEqual([content.self]);
  });
});
