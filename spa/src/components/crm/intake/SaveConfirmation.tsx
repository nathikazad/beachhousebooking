import React, { useEffect, useState } from "react";
import { Toast } from "../ui";

// The Events page consumes the signal once. No name or phone leaves the form.
let saved: { staffId: string; until: number } | undefined;
export function confirmSave(staffId: string) {
  saved = { staffId, until: Date.now() + 10000 };
}
export function SaveConfirmation({ staffId }: { staffId: string }) {
  const [show, setShow] = useState(() => !!saved && saved.staffId === staffId && saved.until > Date.now());
  useEffect(() => {
    saved = undefined;
    if (!show) return;
    const timer = setTimeout(() => setShow(false), 3200);
    return () => clearTimeout(timer);
  }, [show]);
  return <Toast message={show ? "Event saved" : null} />;
}
