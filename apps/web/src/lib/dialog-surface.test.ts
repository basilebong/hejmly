import { describe, expect, test } from "bun:test";
import { nextSurface, type SurfaceState } from "./dialog-surface.ts";

const closed = (surface: SurfaceState["surface"]): SurfaceState => ({ surface, open: false });
const opened = (surface: SurfaceState["surface"]): SurfaceState => ({ surface, open: true });

describe("nextSurface", () => {
  test("while closed, follows the media query", () => {
    expect(nextSurface(closed("drawer"), false, true)).toEqual(closed("dialog"));
    expect(nextSurface(closed("dialog"), false, false)).toEqual(closed("drawer"));
  });

  test("opens on the surface the media query asks for right now", () => {
    expect(nextSurface(closed("drawer"), true, true)).toEqual(opened("dialog"));
    expect(nextSurface(closed("dialog"), true, false)).toEqual(opened("drawer"));
  });

  test("while open, keeps the surface it opened with when the viewport crosses sm", () => {
    expect(nextSurface(opened("drawer"), true, true)).toEqual(opened("drawer"));
    expect(nextSurface(opened("dialog"), true, false)).toEqual(opened("dialog"));
  });

  test("once closed, follows the media query again", () => {
    expect(nextSurface(opened("drawer"), false, true)).toEqual(closed("dialog"));
  });

  test("settles in one step, so syncing it during render cannot loop", () => {
    for (const previous of [
      closed("drawer"),
      closed("dialog"),
      opened("drawer"),
      opened("dialog"),
    ]) {
      for (const open of [false, true]) {
        for (const smUp of [false, true]) {
          const next = nextSurface(previous, open, smUp);
          expect(nextSurface(next, open, smUp)).toEqual(next);
        }
      }
    }
  });
});
