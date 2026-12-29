import { createContext, useContext } from "react";

export const ScrollToTopContext = createContext<() => void>(() => {});

/** Brings the top of the page back into view, for lists that change what is shown there. */
export function useScrollToTop(): () => void {
  return useContext(ScrollToTopContext);
}
