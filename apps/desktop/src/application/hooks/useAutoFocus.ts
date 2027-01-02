import { useEffect } from 'react';
import type { RefObject } from 'react';

/**
 * Focuses the `data-autofocus` control on mount, or the container itself without one, and restores the previous focus on unmount.
 */
export const useAutoFocus = (container: RefObject<HTMLElement | null>): void => {
  useEffect(() => {
    const previous = document.activeElement;
    // Left behind a dialog, the focus would send keys to a hidden form.
    (
      container.current?.querySelector<HTMLElement>('[data-autofocus]') ?? container.current
    )?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [container]);
};
