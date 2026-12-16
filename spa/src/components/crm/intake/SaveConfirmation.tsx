import React, { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { Toast } from "../ui";

// One-shot, staff-scoped handoff. Only opaque IDs survive the route change.
let saved: { staffId: string; eventId: string; until: number } | undefined;
export function confirmSave(staffId: string, eventId: string) {
  saved = { staffId, eventId, until: Date.now() + 10000 };
}
export function SaveConfirmation({ staffId }: { staffId: string }) {
  const router = useRouter();
  const [eventId, setEventId] = useState(() =>
    saved && saved.staffId === staffId && saved.until > Date.now() ? saved.eventId : null,
  );
  useEffect(() => {
    saved = undefined;
    if (!eventId) return;
    const timer = setTimeout(() => setEventId(null), 5000);
    return () => clearTimeout(timer);
  }, [eventId]);
  return (
    <Toast
      message={eventId ? "Event saved" : null}
      action={
        eventId
          ? {
              label: "Open",
              onClick: () => void router.push({ pathname: "/crm/event", query: { id: eventId } }),
            }
          : undefined
      }
    />
  );
}
