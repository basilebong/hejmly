import type { Surface } from "./dialog-surface.ts";

export type FieldFocus<N> =
  | { kind: "idle" }
  | { kind: "waiting"; animation: string; focusAtOpen: N | null };

export type FieldFocusStep<N> = { state: FieldFocus<N>; focusNow: boolean };

export const IDLE_FIELD_FOCUS = { kind: "idle" } as const;

export const fieldFocusOnOpen = <N>(
  surface: Surface,
  runningAnimations: readonly string[],
  focus: N | null,
): FieldFocusStep<N> => {
  const slide = runningAnimations[0];
  if (surface === "dialog" || slide === undefined) {
    return { state: IDLE_FIELD_FOCUS, focusNow: true };
  }
  return { state: { kind: "waiting", animation: slide, focusAtOpen: focus }, focusNow: false };
};

export const fieldFocusOnAnimationEnd = <N>(
  state: FieldFocus<N>,
  ended: { animation: string; ownElement: boolean; focus: N | null },
): FieldFocusStep<N> => {
  if (state.kind === "idle" || !ended.ownElement || ended.animation !== state.animation) {
    return { state, focusNow: false };
  }
  return { state: IDLE_FIELD_FOCUS, focusNow: ended.focus === state.focusAtOpen };
};
