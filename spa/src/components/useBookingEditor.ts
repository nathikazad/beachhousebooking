import { SetStateAction, useEffect, useRef, useState } from "react";
import { BookingDB, BookingForm, defaultForm, Event } from "../utils/lib/bookingType";
import { omitsHistoricalAmounts } from "../utils/lib/bookingRead";
import {
  BookingNotFoundError, BookingWriteError, createBooking, deleteBooking, getBookingHistory, refreshLatestBookingHistory,
} from "../utils/serverCommunicator";

export enum Page {
  BookingPage,
  EventPage,
}

export type CreateBookingState = { form: BookingForm } & (
  | { pageToShow: Page.BookingPage }
  | { pageToShow: Page.EventPage; initialEvent: Event; event: Event; eventIndex?: number }
);

interface Original {
  bookingId: number;
  revision: number;
  booking: BookingDB;
}

export interface BookingFormProps {
  editor: ReturnType<typeof useBookingEditor>;
  className: string;
}

export type CreateEventFormProps = NonNullable<BookingFormProps["editor"]["eventForm"]>;

function emptyEvent(): Event {
  return {
    eventName: "", calendarIds: {}, notes: "", startDateTime: "", endDateTime: "",
    numberOfGuests: 0, properties: [], valetService: false, djService: false,
    kitchenService: false, overNightStay: false, overNightGuests: 0,
    costs: [], finalCost: 0, markForDeletion: false,
  };
}

// Only suggest a new end when the user picks a start. Loading a version or
// explicitly choosing an end must never trigger another date change.
function dateFields(name: string, value: string | null, previousEnd?: string) {
  if (name === "startDateTime" && value && (!previousEnd || Date.parse(previousEnd) <= Date.parse(value))) {
    const end = new Date(value);
    end.setDate(end.getDate() + 1);
    return { startDateTime: value, endDateTime: end.toISOString() };
  }
  return { [name]: value ?? "" };
}

// Keep the same derived fields in both layouts. Viewing an older version
// must never run these calculations against the live draft.
function updateDraft(current: CreateBookingState, change: SetStateAction<CreateBookingState>) {
  const next = typeof change === "function" ? change(current) : change;
  if (next === current) return current;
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
  const [showSecurityDeposit, setShowSecurityDeposit] = useState(false);
  const [showReturnDeposit, setShowReturnDeposit] = useState(false);
  const [loadFailure, setLoadFailure] = useState<"missing" | "unavailable">();
  const [error, setError] = useState<BookingWriteError>();
  const [loading, setLoading] = useState(false);
  const [navigationFailed, setNavigationFailed] = useState<{ action: "save" | "delete"; id: number }>();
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
          setLoadFailure("unavailable");
          return;
        }
        setOriginal({ bookingId, revision: historyCount, booking });
        setDraft({ form: booking, pageToShow: Page.BookingPage });
        setShowSecurityDeposit(!!booking.securityDeposit?.originalSecurityAmount);
        setShowReturnDeposit(!!booking.securityDeposit?.amountReturned);
      }).catch((reason) => {
        if (active) setLoadFailure(reason instanceof BookingNotFoundError ? "missing" : "unavailable");
      });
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

  function handleDateChange(name: string, value: string | null) {
    setFormState((state) => ({
      ...state,
      form: { ...state.form, ...dateFields(name, value, state.form.endDateTime) },
    }));
  }

  function openEvent(eventIndex?: number) {
    const event = eventIndex === undefined ? emptyEvent() : structuredClone(draft.form.events[eventIndex]);
    setFormState(({ form }) => ({
      form, pageToShow: Page.EventPage, initialEvent: event, event, eventIndex,
    }));
  }

  function setEvent(change: SetStateAction<Event>) {
    setFormState((state) => {
      if (state.pageToShow !== Page.EventPage) return state;
      const event = typeof change === "function" ? change(state.event) : change;
      return { ...state, event };
    });
  }

  function finishEvent(action: "apply" | "delete" | "cancel") {
    if (draft.pageToShow !== Page.EventPage) return;
    const { form, event, initialEvent, eventIndex } = draft;
    const id = event.eventId ?? Math.floor(Math.random() * 1000000);
    setFormState((current) => {
      // A previous validation may finish after Cancel or a later edit.
      if (current !== draft) return current;
      if (action === "cancel") return { form, pageToShow: Page.BookingPage };
      const replacement = action === "delete"
        ? { ...initialEvent, markForDeletion: true }
        : { ...event, eventId: id };
      // A legacy event may not yet have an ID. Replace the selected entry
      // in this draft instead of appending its costs and dates a second time.
      const events = eventIndex === undefined
        ? [...form.events, replacement]
        : form.events.map((item, index) => index === eventIndex ? replacement : item);
      const totalCost = events.reduce((sum, item) => sum + (item.markForDeletion ? 0 : item.finalCost), 0);
      return { form: { ...form, events, totalCost }, pageToShow: Page.BookingPage };
    });
  }

  const eventForm = !viewingHistory && draft.pageToShow === Page.EventPage ? {
    event: draft.event,
    selectedEvent: draft.initialEvent,
    edited: draft.event !== draft.initialEvent,
    setEvent,
    handleDateChange: (name: string, value: string | null) =>
      setEvent((event) => ({ ...event, ...dateFields(name, value, event.endDateTime) })),
    onAddEvent: () => finishEvent("apply"),
    deleteEvent: () => finishEvent("delete"),
    cancelAddEvent: () => finishEvent("cancel"),
  } : undefined;

  async function moveFormState(direction: "next" | "previous") {
    if (!original || pending.current || eventForm) return;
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
    onSuccess: (id: number) => void | boolean | Promise<boolean | void>,
    validate?: () => Promise<boolean>
  ) {
    if (!ready || viewingHistory || eventForm || pending.current || (action === "delete" && !original)) return;
    pending.current = true;
    setLoading(true);
    let confirmedId: number | undefined;
    try {
      if (validate && !await validate()) return;
      if (!mounted.current) return;
      if (action === "delete" && original) {
        await deleteBooking(original.bookingId, original.revision);
        confirmedId = original.bookingId;
      } else {
        confirmedId = await createBooking({ ...draft.form, bookingId }, original?.revision);
      }
    } catch (reason) {
      setError(reason instanceof BookingWriteError ? reason : new BookingWriteError(
        "We couldn’t confirm this change. Check the booking before trying again.", "UNKNOWN"
      ));
      return;
    } finally {
      if (confirmedId === undefined) {
        pending.current = false;
        setLoading(false);
      }
    }
    // Once confirmed, the only safe retry is navigation. Keep both forms
    // locked even if the router cancels the transition or rejects it.
    if (!mounted.current) return;
    try {
      if (await onSuccess(confirmedId) !== false) return;
    } catch {
      // Offer a direct link to the saved booking below.
    }
    if (mounted.current) setNavigationFailed({ action, id: confirmedId });
  }

  const formState: CreateBookingState = older ? { form: older, pageToShow: Page.BookingPage } : draft;
  return {
    bookingId, ready, loadFailed: !!loadFailure, missing: loadFailure === "missing",
    error, clearError: () => setError(undefined), navigationFailed,
    formState, setFormState, handleDateChange, currentVersion: older ?? original?.booking, currentIndex,
    viewingHistory, moveFormState, returnToDraft: () => setOlderIndex(undefined), loading, write,
    openEvent, eventForm, edited: draft.form !== (original?.booking ?? emptyForm),
    missingHistoricalAmounts: !!older && omitsHistoricalAmounts(older),
    showSecurityDeposit: older ? !!older.securityDeposit?.originalSecurityAmount : showSecurityDeposit,
    showReturnDeposit: older ? !!older.securityDeposit?.amountReturned : showReturnDeposit,
    setShowSecurityDeposit, setShowReturnDeposit,
  };
}
