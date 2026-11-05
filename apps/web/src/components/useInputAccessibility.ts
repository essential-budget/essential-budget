import { useCallback, useRef } from "react";

/** Ionic mounts native fields after their owner; fence late label updates. */
export function useInputAccessibility(
  label: string,
  invalid = false,
  errorId?: string,
) {
  const current = useRef<symbol | null>(null);
  return useCallback(
    (host: HTMLIonInputElement | HTMLIonSearchbarElement | null) => {
      const epoch = Symbol();
      current.current = epoch;
      void host?.getInputElement().then((input) => {
        if (current.current !== epoch) return;
        input.setAttribute("aria-label", label);
        input.setAttribute("aria-invalid", String(invalid));
        if (invalid && errorId) input.setAttribute("aria-describedby", errorId);
        else input.removeAttribute("aria-describedby");
      });
    },
    [label, invalid, errorId],
  );
}
