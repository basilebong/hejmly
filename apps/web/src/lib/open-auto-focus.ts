type AutoFocusHandler = (event: Event) => void;

export type FocusContainer<N> = {
  contains: (node: N | null) => boolean;
  focus: (options?: FocusOptions) => void;
  ownerDocument: { activeElement: N | null };
};

export const focusInsideOnOpen =
  <N>(
    handler: AutoFocusHandler | undefined,
    contentOf: (event: Event) => FocusContainer<N> | null,
  ): AutoFocusHandler =>
  (event) => {
    handler?.(event);
    event.preventDefault();
    const content = contentOf(event);
    if (content === null || content.contains(content.ownerDocument.activeElement)) return;
    content.focus({ preventScroll: true });
  };
