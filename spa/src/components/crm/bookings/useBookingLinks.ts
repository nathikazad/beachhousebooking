import { useCallback } from "react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { Session } from "../follow-ups/model";
import { useRead } from "../useRead";
import { readLinks } from "./request";

export function useBookingLinks(session: Session, event: EventRecord, readVersion = 0) {
  const {
    client,
    staff: { auth_user_id },
  } = session;
  const { id, revision } = event;
  // Booking can change without an event revision. Rechecking staff alone
  // must not start another read after a permission failure.
  const load = useCallback(
    async (signal: AbortSignal) => ({
      readVersion,
      list: await readLinks({ client, staff: { auth_user_id } }, id, revision, signal),
    }),
    [client, auth_user_id, id, revision, readVersion],
  );
  const { result } = useRead(load);
  return result && "data" in result ? result.data.list : result ? null : undefined;
}

export function dismissBookingDialog() {
  const dialog = document.querySelector("[data-crm-booking]")?.closest("dialog[open]");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}
