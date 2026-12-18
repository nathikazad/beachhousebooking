import { useEffect } from "react";

type BrowserNavigation = {
  currentEntry: { index: number } | null;
  entries(): { sameDocument: boolean; url: string | null }[];
};

// After a reload or a direct link, Back can unload the whole document before
// the Pages Router sees popstate. Give the sheet one same-page entry in that
// case. Normal in-app visits retain their existing route guards and Forward.
export function useDirectSheetBack(open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    const entry = history.state;
    if (!open || !entry?.__N || !entry.key) return;
    const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
    const previous = navigation?.currentEntry && navigation.entries()[navigation.currentEntry.index - 1];
    const url = location.href;
    if (previous?.sameDocument && previous.url !== url) return;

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
