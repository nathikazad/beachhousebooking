import { useCallback, useContext, useEffect, useLayoutEffect, type MouseEvent, type RefObject } from "react";
import { rememberTodayVisit, takeTodayVisit, timelineEntry } from "../events/returnPosition";
import { ModalVisibility } from "../ui/feedback";
import { restoreFocus } from "../ui/layout";

function links(page: HTMLElement) {
  return Array.from(page.querySelectorAll<HTMLAnchorElement>("a[data-appointment]"));
}

export function useVisitReturn(
  staffId: string,
  loaded: boolean,
  fallback: RefObject<HTMLElement>,
  scroll?: RefObject<HTMLDivElement>,
) {
  const visible = useContext(ModalVisibility);
  const remember = useCallback(
    (link: HTMLAnchorElement, entry = timelineEntry()) => {
      const page = scroll?.current;
      const { event: eventId, appointment: appointmentId } = link.dataset;
      if (!page || !eventId || !appointmentId) return;
      rememberTodayVisit({
        staffId,
        eventId,
        appointmentId,
        offset: link.getBoundingClientRect().top - page.getBoundingClientRect().top,
      }, entry);
    },
    [scroll, staffId],
  );

  // Forward has no click. Capture the departing list key while still on
  // Today, and only remember a link that is actually in this staff list.
  useLayoutEffect(() => {
    const entry = timelineEntry();
    // A popstate may also be Back to a copied detail. Without browser
    // entry keys we can only trust a live click from Today.
    if (!entry.browserKey) return;
    function onPop() {
      const page = scroll?.current;
      const link = page && links(page).find((item) => item.href === location.href);
      if (link) remember(link, entry);
    }
    window.addEventListener("popstate", onPop, true);
    return () => window.removeEventListener("popstate", onPop, true);
  }, [remember, scroll]);

  useEffect(() => {
    const page = scroll?.current;
    if (!loaded || !visible || !page?.isConnected) return;
    const saved = takeTodayVisit(staffId);
    if (!saved || document.activeElement !== document.body) return;
    // A fresh read can move or remove the row. Never focus a sibling.
    const link = links(page).find(
      (item) => item.dataset.appointment === saved.appointmentId && item.dataset.event === saved.eventId,
    );
    if (link && Number.isFinite(saved.offset)) {
      page.scrollTop += link.getBoundingClientRect().top - page.getBoundingClientRect().top - saved.offset;
    }
    restoreFocus(link ?? fallback.current);
  }, [loaded, visible, scroll, staffId, fallback]);

  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) remember(e.currentTarget);
  };
}
