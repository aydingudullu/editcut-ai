import { useState } from 'react';

/**
 * Returns true once `open` has been true at least once, and stays true afterwards.
 * Used to mount lazily-loaded modals on first open and then keep them mounted, so
 * their internal state survives close/reopen exactly as before code-splitting.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [openedOnce, setOpenedOnce] = useState(open);
  if (open && !openedOnce) {
    setOpenedOnce(true);
  }
  return openedOnce || open;
}
