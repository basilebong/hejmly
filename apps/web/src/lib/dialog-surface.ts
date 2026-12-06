export type Surface = "drawer" | "dialog";

export type SurfaceState = { readonly surface: Surface; readonly open: boolean };

export const nextSurface = (
  previous: SurfaceState,
  open: boolean,
  smUp: boolean,
): SurfaceState => ({
  surface: previous.open && open ? previous.surface : smUp ? "dialog" : "drawer",
  open,
});
