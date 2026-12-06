import { describe, expect, test } from "bun:test";
import {
  type FieldFocus,
  fieldFocusOnAnimationEnd,
  fieldFocusOnOpen,
  IDLE_FIELD_FOCUS,
} from "./open-field-focus.ts";

type FakeNode = { name: string };
const title: FakeNode = { name: "title" };
const description: FakeNode = { name: "description" };

const waiting = (focus: FakeNode | null): FieldFocus<FakeNode> => ({
  kind: "waiting",
  animation: "slideFromBottom",
  focusAtOpen: focus,
});

describe("fieldFocusOnOpen", () => {
  test("a centred dialog focuses the field at once, whatever is animating", () => {
    expect(fieldFocusOnOpen("dialog", ["zoomIn"], title)).toEqual({
      state: IDLE_FIELD_FOCUS,
      focusNow: true,
    });
  });

  test("a drawer that is still sliding in waits for that slide to end", () => {
    expect(fieldFocusOnOpen("drawer", ["slideFromBottom"], title)).toEqual({
      state: waiting(title),
      focusNow: false,
    });
  });

  test("a drawer with no slide running focuses the field at once", () => {
    expect(fieldFocusOnOpen("drawer", [], title)).toEqual({
      state: IDLE_FIELD_FOCUS,
      focusNow: true,
    });
  });
});

describe("fieldFocusOnAnimationEnd", () => {
  test("focuses the field when the drawer's own slide-in ends", () => {
    expect(
      fieldFocusOnAnimationEnd(waiting(title), {
        animation: "slideFromBottom",
        ownElement: true,
        focus: title,
      }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: true });
  });

  test("ignores an animation that ended on an element inside the drawer", () => {
    const state = waiting(title);
    expect(
      fieldFocusOnAnimationEnd(state, {
        animation: "slideFromBottom",
        ownElement: false,
        focus: title,
      }),
    ).toEqual({ state, focusNow: false });
  });

  test("ignores the close animation, so closing mid-slide never focuses anything", () => {
    const state = waiting(title);
    expect(
      fieldFocusOnAnimationEnd(state, {
        animation: "slideToBottom",
        ownElement: true,
        focus: title,
      }),
    ).toEqual({ state, focusNow: false });
  });

  test("leaves focus where the person put it during the slide", () => {
    expect(
      fieldFocusOnAnimationEnd(waiting(title), {
        animation: "slideFromBottom",
        ownElement: true,
        focus: description,
      }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
  });

  test("focuses at most once per opening", () => {
    const ended = { animation: "slideFromBottom", ownElement: true, focus: title };
    const first = fieldFocusOnAnimationEnd(waiting(title), ended);
    expect(fieldFocusOnAnimationEnd(first.state, ended)).toEqual({
      state: IDLE_FIELD_FOCUS,
      focusNow: false,
    });
  });
});
