import { useEffect } from "react";

type BrowserNavigation = {
  currentEntry: { index: number } | null;
  entries(): { sameDocument: boolean; url: string | null }[];
};

function browserNavigation() {
  return (window as Window & { navigation?: BrowserNavigation }).navigation;
}

// Pages Router guards run after the browser has moved. A cancelled Forward
// needs the opposite correction from Back. Never call history.go(0) (reload).
export function rememberRoute() {
  const from = browserNavigation()?.currentEntry?.index;
  return () => {
    const to = browserNavigation()?.currentEntry?.index;
    if (from === undefined || to === undefined) history.forward();
    else if (from !== to) history.go(from - to);
  };
}

// After a reload or a direct link, Back can unload the whole document before
// the Pages Router sees popstate. Give the sheet one same-page entry in that
// case only when doing so would not discard a Forward destination.
export function useDirectSheetBack(open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    const entry = history.state;
    if (!open || !entry?.__N || !entry.key) return;
    const navigation = browserNavigation();
    const url = location.href;
    const index = navigation?.currentEntry?.index;
    if (navigation && index !== undefined) {
      const entries = navigation.entries();
      const previous = entries[index - 1];
      if (previous?.sameDocument && previous.url !== url) return;
      if (entries.slice(index + 1).some((e) => !e.sameDocument || e.url !== url)) return;
    } else if (history.length > 1) return;

    const sheet = crypto.randomUUID();
    history.pushState({ ...entry, crmSheet: sheet }, "");
    function dismiss(event: PopStateEvent) {
      if (location.href !== url || event.state?.key !== entry.key) return;
      event.stopImmediatePropagation();
      setOpen(false);
    }
    window.addEventListener("popstate", dismiss, true);
    return () => {
      window.removeEventListener("popstate", dismiss, true);
      if (history.state?.crmSheet === sheet) history.back();
    };
  }, [open, setOpen]);
}
