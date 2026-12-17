import React, { useRef, useState } from "react";
import { functionFocus } from "../functions/FunctionAvailability";
import type { BookingList } from "../../../utils/lib/crm/bookingLinks";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import type { HoldAction } from "../../../utils/lib/crm/holds";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { Session } from "../follow-ups/model";
import { Button } from "../ui";
import { CoverageChanges, HoldSheet, type Selection } from "./HoldSheet";
import s from "./bookings.module.css";

type Props = {
  event: EventRecord;
  session: Session;
  disabled: boolean;
  data?: BookingList | null;
  onChanged: (committed: boolean, revision?: number) => void;
};

export function useReservationPanel({ event, session, data, disabled, onChanged }: Props) {
  const [selection, select] = useState<Selection>();
  const returnFocus = useRef<() => void>();
  const [conflict, setConflict] = useState(false);
  const needsReview = data?.links.some((link) => link.current.some((id) => !link.covered.includes(id)));
  const canReopen = event.stage === "converted" && needsReview;
  const active = !disabled && data?.actions;
  const fullyCovered =
    active &&
    isOpenStage(event.stage) &&
    event.functions.length > 0 &&
    event.functions.every((item) => {
      const slots = Object.values(data?.availability?.[item.id] ?? {});
      return (
        data?.covered.includes(item.id) &&
        slots.length > 0 &&
        slots.every((s) => s.kind === "booked" || s.kind === "held_here")
      );
    });
  const mode = (action: HoldAction) => (action === "release_hold" ? "release_hold" : "hold");
  function open(functionId: string, action: HoldAction, button: HTMLElement) {
    if (active && data && active[functionId] === action) {
      returnFocus.current = functionFocus(button);
      setConflict(false);
      select({ event, data, functionId, mode: mode(action) });
    }
  }
  function close(saved?: boolean, competing = false) {
    returnFocus.current?.();
    returnFocus.current = undefined;
    select(undefined);
    setConflict(competing);
    if (saved !== undefined) onChanged(saved, saved && selection ? selection.event.revision + 1 : undefined);
  }
  function eligible(value: Selection) {
    if (!active) return false;
    if (value.mode === "reopen") return canReopen;
    const action = active[value.functionId];
    return !!action && mode(action) === value.mode;
  }
  const stale =
    !!selection &&
    (!eligible(selection) ||
      event.id !== selection.event.id ||
      event.revision !== selection.event.revision ||
      data?.review !== selection.data.review);
  const notices = (
    <>
      {fullyCovered && (
        <p role="status">
          All remaining functions have holds or bookings. This inquiry and its follow-ups are still open.
        </p>
      )}
      {conflict && (
        <p className={s.review} role="alert">
          Someone else reserved this time. Check the latest availability above.
        </p>
      )}
      {data === null && (
        <div className={s.stack}>
          <p role="alert">Couldn’t check Booking.</p>
          <Button tone="secondary" disabled={disabled} onClick={() => onChanged(false)}>
            Refresh event
          </Button>
        </div>
      )}
      {data && needsReview && (
        <div className={s.stack}>
          <CoverageChanges data={data} />
          {canReopen && (
            <Button
              tone="secondary"
              disabled={!active}
              onClick={() => select({ event, data, mode: "reopen" })}
            >
              Reopen event
            </Button>
          )}
        </div>
      )}
    </>
  );
  const sheet = selection && (
    <HoldSheet
      selection={selection}
      session={session}
      stale={stale}
      unavailable={!!active && !!data?.availability && !eligible(selection)}
      close={close}
      refresh={() => onChanged(false)}
      latest={
        stale && data && eligible(selection) && event.id === selection.event.id
          ? () => select({ ...selection, event, data })
          : undefined
      }
    />
  );
  const removal = { session, eventId: event.id, enabled: !!active, plan: data?.removal, onChanged };
  return { onAction: active ? open : undefined, actions: data?.actions, notices, sheet, removal };
}
