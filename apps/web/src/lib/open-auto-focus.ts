type AutoFocusHandler = (event: Event) => void;

export const preventAutoFocusAfter =
  (handler: AutoFocusHandler | undefined): AutoFocusHandler =>
  (event) => {
    handler?.(event);
    event.preventDefault();
  };
