import { useMemo, useSyncExternalStore } from "react";

export const SM_UP = "(min-width: 40rem)";

export type MediaQuerySource = {
  readonly matches: boolean;
  addEventListener: (type: "change", listener: () => void) => void;
  removeEventListener: (type: "change", listener: () => void) => void;
};

type MediaQueryStore = {
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => boolean;
};

export const mediaQueryStore = (source: MediaQuerySource): MediaQueryStore => ({
  subscribe: (onChange) => {
    source.addEventListener("change", onChange);
    return () => source.removeEventListener("change", onChange);
  },
  getSnapshot: () => source.matches,
});

export const useMediaQuery = (query: string): boolean => {
  const store = useMemo(() => mediaQueryStore(window.matchMedia(query)), [query]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
};
