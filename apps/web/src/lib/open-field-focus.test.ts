import { describe, expect, test } from "bun:test";
import {
  type FieldFocus,
  fieldFocusOnAnimationEnd,
  fieldFocusOnContentChange,
  fieldFocusOnOpen,
  IDLE_FIELD_FOCUS,
} from "./open-field-focus.ts";

type FakeNode = { name: string };
const title: FakeNode = { name: "title" };
const description: FakeNode = { name: "description" };

const sliding = (focus: FakeNode | null): FieldFocus<FakeNode> => ({
  kind: "sliding",
  animation: "slideFromBottom",
  focusAtOpen: focus,
});

const awaitingField = (focus: FakeNode | null): FieldFocus<FakeNode> => ({
  kind: "awaitingField",
  focusAtSettle: focus,
});

describe("fieldFocusOnOpen", () => {
  test("a centred dialog focuses the field at once, whatever is animating", () => {
    expect(fieldFocusOnOpen("dialog", ["zoomIn"], { focus: title, fieldPresent: true })).toEqual({
      state: IDLE_FIELD_FOCUS,
      focusNow: true,
    });
  });

  test("a drawer that is still sliding in waits for that slide to end", () => {
    expect(
      fieldFocusOnOpen("drawer", ["slideFromBottom"], { focus: title, fieldPresent: true }),
    ).toEqual({ state: sliding(title), focusNow: false });
  });

  test("a drawer with no slide running focuses the field at once", () => {
    expect(fieldFocusOnOpen("drawer", [], { focus: title, fieldPresent: true })).toEqual({
      state: IDLE_FIELD_FOCUS,
      focusNow: true,
    });
  });

  test("a dialog whose field has not mounted yet waits for it", () => {
    expect(fieldFocusOnOpen("dialog", ["zoomIn"], { focus: title, fieldPresent: false })).toEqual({
      state: awaitingField(title),
      focusNow: false,
    });
  });
});

describe("fieldFocusOnAnimationEnd", () => {
  const slideEnd = { animation: "slideFromBottom", ownElement: true };

  test("focuses the field when the drawer's own slide-in ends", () => {
    expect(
      fieldFocusOnAnimationEnd(sliding(title), { ...slideEnd, focus: title, fieldPresent: true }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: true });
  });

  test("waits for a field that has not mounted by the time the slide ends", () => {
    expect(
      fieldFocusOnAnimationEnd(sliding(title), { ...slideEnd, focus: title, fieldPresent: false }),
    ).toEqual({ state: awaitingField(title), focusNow: false });
  });

  test("ignores an animation that ended on an element inside the drawer", () => {
    const state = sliding(title);
    expect(
      fieldFocusOnAnimationEnd(state, {
        ...slideEnd,
        ownElement: false,
        focus: title,
        fieldPresent: true,
      }),
    ).toEqual({ state, focusNow: false });
  });

  test("ignores the close animation, so closing mid-slide never focuses anything", () => {
    const state = sliding(title);
    expect(
      fieldFocusOnAnimationEnd(state, {
        animation: "slideToBottom",
        ownElement: true,
        focus: title,
        fieldPresent: true,
      }),
    ).toEqual({ state, focusNow: false });
  });

  test("leaves focus where the person put it during the slide", () => {
    expect(
      fieldFocusOnAnimationEnd(sliding(title), {
        ...slideEnd,
        focus: description,
        fieldPresent: true,
      }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
  });

  test("focuses at most once per opening", () => {
    const ended = { ...slideEnd, focus: title, fieldPresent: true };
    const first = fieldFocusOnAnimationEnd(sliding(title), ended);
    expect(fieldFocusOnAnimationEnd(first.state, ended)).toEqual({
      state: IDLE_FIELD_FOCUS,
      focusNow: false,
    });
  });

  test("a slide end does not disturb a modal already waiting for its field", () => {
    const state = awaitingField(title);
    expect(
      fieldFocusOnAnimationEnd(state, { ...slideEnd, focus: title, fieldPresent: true }),
    ).toEqual({ state, focusNow: false });
  });
});

describe("fieldFocusOnContentChange", () => {
  test("focuses a field that mounts after the modal settled", () => {
    expect(
      fieldFocusOnContentChange(awaitingField(title), {
        open: true,
        focus: title,
        fieldPresent: true,
      }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: true });
  });

  test("keeps waiting while the content changes without the field", () => {
    const state = awaitingField(title);
    expect(
      fieldFocusOnContentChange(state, { open: true, focus: title, fieldPresent: false }),
    ).toEqual({ state, focusNow: false });
  });

  test("stops waiting once the person has moved focus, and never takes it back", () => {
    const moved = fieldFocusOnContentChange(awaitingField(title), {
      open: true,
      focus: description,
      fieldPresent: false,
    });
    expect(moved).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
    expect(
      fieldFocusOnContentChange(moved.state, { open: true, focus: title, fieldPresent: true }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
  });

  test("stops waiting when the modal closes before the field appears", () => {
    const closed = fieldFocusOnContentChange(awaitingField(title), {
      open: false,
      focus: title,
      fieldPresent: false,
    });
    expect(closed).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
  });

  test("does not focus a field that appears while the modal is closing", () => {
    expect(
      fieldFocusOnContentChange(awaitingField(title), {
        open: false,
        focus: title,
        fieldPresent: true,
      }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
  });

  test("leaves a drawer that is still sliding to its slide end", () => {
    const state = sliding(title);
    expect(
      fieldFocusOnContentChange(state, { open: true, focus: title, fieldPresent: true }),
    ).toEqual({ state, focusNow: false });
  });

  test("does nothing once idle", () => {
    expect(
      fieldFocusOnContentChange(IDLE_FIELD_FOCUS, { open: true, focus: title, fieldPresent: true }),
    ).toEqual({ state: IDLE_FIELD_FOCUS, focusNow: false });
  });
});
