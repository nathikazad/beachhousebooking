import { useEffect, useRef } from "react";

// Guard only the spot where a tap just changed the controls underneath it.
export const REPEAT_TAP_MS = 400;
const REPEAT_TAP_PX = 22; // Half a 44px touch target.

// A scroll or closing sheet can put another field or the sticky action under
// the finger. Capture on the screen because the footer is outside the form.
export function useRepeatGuard(layout: React.RefObject<HTMLDivElement>, enabled = true) {
  const accepted = useRef<{ x: number; y: number; time: number }>();
  useEffect(() => {
    const screen = layout.current;
    if (!enabled || !screen) return;
    function ignoreRepeat(event: MouseEvent | TouchEvent) {
      const last = accepted.current;
      if (!last) return;
      // Keyboard and assistive technology clicks report no click count.
      const point = "changedTouches" in event ? event.changedTouches[0] : event.detail ? event : undefined;
      if (!point) return;
      const elapsed = event.timeStamp - last.time;
      const distance = Math.hypot(point.clientX - last.x, point.clientY - last.y);
      if (elapsed < 0 || (elapsed >= REPEAT_TAP_MS && event.detail < 2) || distance >= REPEAT_TAP_PX) {
        accepted.current = undefined;
        return;
      }
      // Cancel focus on press and activation on click, including native radios.
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    }
    const options = { capture: true, passive: false };
    const types = ["touchend", "mousedown", "click"] as const;
    for (const type of types) screen.addEventListener(type, ignoreRepeat, options);
    return () => {
      accepted.current = undefined;
      for (const type of types) screen.removeEventListener(type, ignoreRepeat, options);
    };
  }, [layout, enabled]);
  return (event: React.MouseEvent) => {
    const { clientX: x, clientY: y, detail, timeStamp: time } = event.nativeEvent;
    // A positionless activation has no area to guard.
    accepted.current = detail && (x || y) ? { x, y, time } : undefined;
  };
}
