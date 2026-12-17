import { SetStateAction, useEffect, useRef, useState } from "react";
import { BookingDB, BookingForm, defaultForm, Event } from "../utils/lib/bookingType";
import {
  BookingWriteError, createBooking, deleteBooking, getBookingHistory, refreshLatestBookingHistory,
} from "../utils/serverCommunicator";

export enum Page {
  BookingPage,
  EventPage,
}

export interface CreateBookingState {
  form: BookingForm;
  pageToShow: Page;
}

interface Original {
  bookingId: number;
  revision: number;
  booking: BookingDB;
}

export interface BookingFormProps {
  editor: ReturnType<typeof useBookingEditor>;
  className: string;
}

// Keep the same derived fields in both layouts. Viewing an older version
// must never run these calculations against the live draft.
function updateDraft(current: CreateBookingState, change: SetStateAction<CreateBookingState>) {
  const next = typeof change === "function" ? change(current) : change;
  let form = next.form;
  if (form.events !== current.form.events && form.bookingType === "Event") {
    const active = form.events.filter((event) => !event.markForDeletion);
    if (active.length || form.status !== "Inquiry") {
      const starts = active.map((event) => Date.parse(event.startDateTime));
      const ends = active.map((event) => Date.parse(event.endDateTime));
      form = {
        ...form,
        numberOfEvents: active.length,
        startDateTime: active.length ? new Date(Math.min(...starts)).toISOString() : "",
        endDateTime: active.length ? new Date(Math.max(...ends)).toISOString() : "",
      };
    }
  }
  if (form.totalCost !== current.form.totalCost) {
    const afterTaxTotal = form.totalCost + (form.tax ?? 0);
    form = { ...form, afterTaxTotal, outstanding: afterTaxTotal - form.paid };
  }
  return { ...next, form };
}

// One editing session per route. Both responsive forms use the same draft,
// including its original revision, even when the viewport changes mid-edit.
export function useBookingEditor(bookingId?: number) {
  const [emptyForm] = useState(defaultForm);
  const [draft, setDraft] = useState<CreateBookingState>({
    form: emptyForm, pageToShow: Page.BookingPage,
  });
  const [original, setOriginal] = useState<Original>();
  const [history, setHistory] = useState<BookingDB[]>([]);
  const [olderIndex, setOlderIndex] = useState<number>();
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [showSecurityDeposit, setShowSecurityDeposit] = useState(false);
  const [showReturnDeposit, setShowReturnDeposit] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<BookingWriteError>();
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (bookingId !== undefined) {
      // Cached list summaries can omit payments, even for a one-version booking.
      // Never attach a fresh revision to a draft that came from a summary.
      refreshLatestBookingHistory(bookingId).then(({ history, historyCount }) => {
        if (!active) return;
        const booking = history[history.length - 1];
        if (!booking || (booking.bookingId !== undefined && booking.bookingId !== bookingId) ||
            !Number.isSafeInteger(historyCount) || historyCount < 1) {
          setLoadFailed(true);
          return;
        }
        setOriginal({ bookingId, revision: historyCount, booking });
        setDraft({ form: booking, pageToShow: Page.BookingPage });
        setShowSecurityDeposit(!!booking.securityDeposit?.originalSecurityAmount);
        setShowReturnDeposit(!!booking.securityDeposit?.amountReturned);
      }).catch(() => { if (active) setLoadFailed(true); });
    }
    return () => { active = false; mounted.current = false; };
  }, [bookingId]);

  const ready = bookingId === undefined || original?.bookingId === bookingId;
  const latestIndex = (original?.revision ?? 1) - 1;
  const currentIndex = olderIndex ?? latestIndex;
  const older = olderIndex === undefined ? undefined : history[olderIndex];
  const viewingHistory = olderIndex !== undefined;

  function setFormState(change: SetStateAction<CreateBookingState>) {
    if (!ready || viewingHistory || pending.current) return;
    setDraft((current) => updateDraft(current, change));
  }

  async function moveFormState(direction: "next" | "previous") {
    if (!original || pending.current) return;
    const index = currentIndex + (direction === "next" ? 1 : -1);
    if (index < 0 || index > latestIndex) return;
    if (index === latestIndex) {
      setOlderIndex(undefined);
      return;
    }
    if (!history.length) {
      pending.current = true;
      setLoading(true);
      try {
        const versions = await getBookingHistory({ bookingId: original.bookingId });
        if (versions.length !== original.revision) {
          setError(new BookingWriteError("Booking history changed. Reload to see the latest version.", "BOOKING_STALE"));
          return;
        }
        setHistory(versions);
      } catch {
        setError(new BookingWriteError("Unable to load booking history. Please try again.", "HISTORY"));
        return;
      } finally {
        pending.current = false;
        setLoading(false);
      }
    }
    setOlderIndex(index);
  }

  async function write(
    action: "save" | "delete",
    onSuccess: (id: number) => void,
    validate?: () => Promise<boolean>
  ) {
    if (!ready || viewingHistory || pending.current || (action === "delete" && !original)) return;
    pending.current = true;
    setLoading(true);
    try {
      if (validate && !await validate()) return;
      if (!mounted.current) return;
      if (action === "delete" && original) {
        await deleteBooking(original.bookingId, original.revision);
        if (mounted.current) onSuccess(original.bookingId);
      } else {
        const id = await createBooking({ ...draft.form, bookingId }, original?.revision);
        if (mounted.current) onSuccess(id);
      }
    } catch (reason) {
      setError(reason instanceof BookingWriteError ? reason : new BookingWriteError(
        "We couldn’t confirm this change. Check the booking before trying again.", "UNKNOWN"
      ));
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return {
    bookingId, ready, loadFailed, error, clearError: () => setError(undefined),
    formState: older ? { form: older, pageToShow: Page.BookingPage } : draft,
    setFormState, currentVersion: older ?? original?.booking, currentIndex,
    viewingHistory, moveFormState, returnToDraft: () => setOlderIndex(undefined), loading, write,
    selectedEvent, setSelectedEvent, edited: draft.form !== (original?.booking ?? emptyForm),
    missingHistoricalAmounts: !!older && older.encodingVersion >= 2,
    showSecurityDeposit: older ? !!older.securityDeposit?.originalSecurityAmount : showSecurityDeposit,
    showReturnDeposit: older ? !!older.securityDeposit?.amountReturned : showReturnDeposit,
    setShowSecurityDeposit, setShowReturnDeposit,
  };
}
