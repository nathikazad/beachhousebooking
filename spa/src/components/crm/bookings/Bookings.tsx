import React, { useCallback, useState } from "react";
import type { BookingList } from "../../../utils/lib/crm/bookingLinks";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { handoffFunctions } from "../../../utils/lib/crm/handoff";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { Session } from "../follow-ups/model";
import { useRead } from "../useRead";
import { Button, TextAction } from "../ui";
import { BookingCard, invalidFunctions } from "./BookingCard";
import { BookingSheet, type Review } from "./BookingSheet";
import { readLinks } from "./request";
import s from "./bookings.module.css";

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

type Props = {
  event: EventRecord;
  session: Session;
  disabled: boolean;
  data?: BookingList | null;
  onChanged: (committed: boolean) => void;
};

export function dismissBookingDialog() {
  const dialog = document.querySelector("[data-crm-booking]")?.closest("dialog[open]");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

export function Bookings({ event, session, data, disabled, onChanged }: Props) {
  const [sheet, setSheet] = useState<Review>();
  const open = isOpenStage(event.stage);
  const rows = data ? handoffFunctions(event.functions, data) : [];
  const uncovered = rows.some((row) => row.state !== "covered");
  const canReopen = uncovered && event.stage === "converted";
  return (
    <>
      {data === undefined ? (
        <p role="status">Checking Booking…</p>
      ) : !data ? (
        <div className={s.stack}>
          <p role="alert">Couldn’t check Booking.</p>
          <Button tone="secondary" disabled={disabled} onClick={() => onChanged(false)}>
            Refresh event
          </Button>
        </div>
      ) : (
        <section className={s.stack} aria-label="Bookings">
          {!!data.links.length && (
            <>
              <div className={s.heading}>
                <h3>
                  Bookings · {data.covered.length} of {rows.length} functions covered
                </h3>
                <TextAction disabled={disabled} onClick={() => onChanged(false)}>
                  Refresh
                </TextAction>
              </div>
              {data.links.map((link) => (
                <BookingCard key={link.id} rows={rows} link={link}>
                  {open && invalidFunctions(link).length > 0 && (
                    <Button
                      tone="secondary"
                      disabled={disabled}
                      onClick={() => setSheet({ event, data, mode: "release", link })}
                    >
                      Review release of #{link.id}
                    </Button>
                  )}
                </BookingCard>
              ))}
            </>
          )}
          {canReopen && <p>Review the uncovered functions and plan a new follow-up.</p>}
          {((open && rows.some((row) => row.state === "unlinked")) || canReopen) && (
            <Button
              tone="secondary"
              disabled={disabled}
              onClick={() => setSheet({ event, data, mode: canReopen ? "reopen" : "link" })}
            >
              {canReopen ? "Reopen event" : "Link existing booking"}
            </Button>
          )}
          {open && !!rows.length && !uncovered && (
            <Button
              tone="secondary"
              disabled={disabled}
              onClick={() => setSheet({ event, data, mode: "convert" })}
            >
              Review conversion
            </Button>
          )}
        </section>
      )}
      {sheet && (
        <BookingSheet
          review={sheet}
          session={session}
          stale={disabled || event.revision !== sheet.event.revision || data?.review !== sheet.data.review}
          refresh={() => onChanged(false)}
          latest={
            data && data !== sheet.data && !disabled
              ? canReopen
                ? () => setSheet({ event, data, mode: "reopen" })
                : "unavailable"
              : undefined
          }
          close={(saved) => {
            setSheet(undefined);
            if (saved !== undefined) onChanged(saved);
          }}
        />
      )}
    </>
  );
}
