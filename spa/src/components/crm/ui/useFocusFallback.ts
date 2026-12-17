import { type RefObject, useEffect, useRef } from "react";
import { restoreFocus } from "./layout";

// Modal restores its opener first. A list refresh or filter reset can remove it.
export function useFocusFallback(active: boolean, target: RefObject<HTMLButtonElement>) {
  const previous = useRef(active);
  useEffect(() => {
    if (previous.current && !active && document.activeElement === document.body) {
      restoreFocus(target.current);
    }
    previous.current = active;
  }, [active, target]);
}
