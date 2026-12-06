import { match } from "ts-pattern";
import type { Surface } from "./dialog-surface.ts";

export type FieldFocus<N> =
  | { kind: "idle" }
  | { kind: "sliding"; animation: string; focusAtOpen: N | null }
  | { kind: "awaitingField"; focusAtSettle: N | null };

export type FieldFocusStep<N> = { state: FieldFocus<N>; focusNow: boolean };

type Snapshot<N> = { focus: N | null; fieldPresent: boolean };

export const IDLE_FIELD_FOCUS = { kind: "idle" } as const;

const unchanged = <N>(state: FieldFocus<N>): FieldFocusStep<N> => ({ state, focusNow: false });

const stop: FieldFocusStep<never> = { state: IDLE_FIELD_FOCUS, focusNow: false };

const settle = <N>(now: Snapshot<N>): FieldFocusStep<N> =>
  now.fieldPresent
    ? { state: IDLE_FIELD_FOCUS, focusNow: true }
    : { state: { kind: "awaitingField", focusAtSettle: now.focus }, focusNow: false };

export const fieldFocusOnOpen = <N>(
  surface: Surface,
  runningAnimations: readonly string[],
  now: Snapshot<N>,
): FieldFocusStep<N> => {
  const slide = runningAnimations[0];
  if (surface === "dialog" || slide === undefined) return settle(now);
  return { state: { kind: "sliding", animation: slide, focusAtOpen: now.focus }, focusNow: false };
};

export const fieldFocusOnAnimationEnd = <N>(
  state: FieldFocus<N>,
  ended: Snapshot<N> & { animation: string; ownElement: boolean },
): FieldFocusStep<N> =>
  match(state)
    .with({ kind: "idle" }, { kind: "awaitingField" }, () => unchanged(state))
    .with({ kind: "sliding" }, (sliding) => {
      if (!ended.ownElement || ended.animation !== sliding.animation) return unchanged(state);
      return ended.focus === sliding.focusAtOpen ? settle(ended) : stop;
    })
    .exhaustive();

export const fieldFocusOnContentChange = <N>(
  state: FieldFocus<N>,
  now: Snapshot<N> & { open: boolean },
): FieldFocusStep<N> =>
  match(state)
    .with({ kind: "idle" }, { kind: "sliding" }, () => unchanged(state))
    .with({ kind: "awaitingField" }, (awaiting) => {
      if (!now.open || now.focus !== awaiting.focusAtSettle) return stop;
      return now.fieldPresent ? { state: IDLE_FIELD_FOCUS, focusNow: true } : unchanged(state);
    })
    .exhaustive();
