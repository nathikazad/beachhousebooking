import { workOpen } from "../../utils/lib/crm/stages";
import { dismissDropdown } from "../../components/crm/ui/Dropdown";
import { StageSheet } from "../../components/crm/outcomes/StageSheet";
import type { DecisionChange } from "../../components/crm/outcomes/submit";
import { QuoteOutcomeSheet, LostDecision, OutcomeToast, dismissOutcome } from "../../components/crm/outcomes";
import { dismissBookingDialog, useBookingLinks } from "../../components/crm/bookings/useBookingLinks";
import { useReservationPanel } from "../../components/crm/bookings/useReservationPanel";
import { MarkQuoteSent, dismissSentQuote } from "../../components/crm/quote-sent";
import { SiteVisits, dismissVisitDialog, useVisitHistory } from "../../components/crm/visits";
import { ModalVisibility } from "../../components/crm/ui/feedback";
import { ended } from "../../utils/lib/crm/bookingLinks";
import { dismissContactScreen } from "../../components/crm/contacts/controls";
import { SavedContacts } from "../../components/crm/contacts";
import { OriginalPhotos } from "../../components/crm/photos/OriginalPhotos";
import { ProgressUpdates, type ProgressLeaveState } from "../../components/crm/progress";
import { QuoteDetails } from "../../components/crm/quotes/QuoteDetails";
import { PricingSummary } from "../../components/crm/pricing/PricingFields";
import { SavedPricing } from "../../components/crm/pricing/SavedPricing";
import type { QuoteVersion } from "../../utils/lib/crm/quoteHistory";
import { QuoteSummary } from "../../components/crm/quotes/QuoteSummary";
import { SavedFunctions, dismissFunctionDialog } from "../../components/crm/functions";
import { OwnerEditor } from "../../components/crm/events/OwnerEditor";
import { EventRevisionCheck } from "../../components/crm/events/EventRevisionCheck";
import { dismissAssignment } from "../../components/crm/follow-ups/Assignment";
import { SaveHandoff } from "../../components/crm/intake/handoff";
import { EventReminders, type EditingState } from "../../components/crm/follow-ups";
import { EventDetailsScreen } from "../../components/crm/events/EventDetailsScreen";
import { SectionEditor, type Section } from "../../components/crm/events/SectionEditor";
import { saveSection } from "../../components/crm/events/save";
import { openedFromEvents, openedFromToday } from "../../components/crm/events/returnPosition";
import { useRouter } from "next/router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { refreshBookingStage } from "../../utils/lib/crm/refreshBookingStage";
import { getEvent, type EventRecord } from "../../utils/lib/crm/reads";
import { eventStaff, SavedEventSummary } from "../../components/crm/intake/Review";
import { useCrmSession } from "../../components/crm/session";
import { useRead } from "../../components/crm/useRead";
import {
  Button,
  Header,
  MobileLayout,
  ReviewSection,
  TextAction,
  rememberRoute,
} from "../../components/crm/ui";
import { FiEdit2 } from "react-icons/fi";
import s from "../../components/crm/workspace.module.css";
import { Skelly } from "use-skelly/react";

// How long a tap held behind a Notes save may wait before it is dropped.
const HELD_TAP_MS = 3000;

function routeId(value: string | string[] | undefined) {
  return typeof value === "string" && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

async function readEvent(client: Parameters<typeof getEvent>[0], id: string, signal?: AbortSignal) {
  const verified = await refreshBookingStage(client, id, signal);
  signal?.throwIfAborted();
  const event = await getEvent(client, id, signal);
  if (!verified && event?.booking_stage) return { ...event, bookingUnverified: true };
  return event;
}

export default function EventPage() {
  const router = useRouter();
  const id = routeId(router.query.id);
  const handoff = React.useContext(SaveHandoff);
  const [arrival,setArrival] = useState(() => handoff?.current);
  React.useLayoutEffect(() => { if (handoff) handoff.current = undefined; }, [handoff]);
  const appointmentId = router.query.from === "today" ? routeId(router.query.appointment) : undefined;
  const { client, staff } = useCrmSession();
  const load = useCallback((signal: AbortSignal) => (id ? readEvent(client, id, signal) : Promise.resolve(null)), [client, id]);
  const { result, reload } = useRead(load);
  React.useEffect(() => {
    if (router.isReady && arrival && (id !== arrival.id || (result && "data" in result && result.data)))
      setArrival(undefined);
  }, [arrival,id,result,router.isReady]);
  const back = (mayReplace?: () => boolean) => {
    if (
      id &&
      ((router.query.from === "events" && openedFromEvents(staff.id, id)) ||
        (appointmentId && openedFromToday(staff.id, id, appointmentId)))
    )
      router.back();
    else if (!mayReplace || mayReplace())
      void router.replace(router.query.from === "today" ? "/crm" : "/crm/events");
  };
  if (router.isReady && result && "data" in result && result.data) {
    return <Details arrival={arrival?.id === id ? arrival : undefined} key={result.data.id} initial={result.data} appointmentId={appointmentId} back={back} />;
  }
  return (
    <MobileLayout header={<Header title="Event details" onBack={() => back()} />}>
      {!router.isReady || !result ? (
        <Skelly preset="generic" rows={6} />
      ) : "failed" in result ? (
        <>
          <p role="alert">Couldn’t load this event.</p>
          <Button onClick={reload}>Try again</Button>
        </>
      ) : (
        <p role="alert">Event unavailable. Go back to Events to choose another.</p>
      )}
    </MobileLayout>
  );
}

type EditableSection = Section | "pricing" | "owner";

function Details({
  arrival,
  initial,
  appointmentId,
  back,
}: {
  arrival?: { prompt: boolean };
  initial: EventRecord;
  appointmentId?: string;
  back: (mayReplace: () => boolean) => void;
}) {
  const router = useRouter();
  const session = useCrmSession();
  const { client, staff, recheck, listVersion } = session;
  const [record, setRecord] = useState(initial);
  const [bookingVersion, setBookingVersion] = useState(0);
  const active = workOpen(record);
  const bookings = useBookingLinks(session, record, bookingVersion);
  const [offline, setOffline] = useState(false);
  const refreshBookings = useCallback(() => setBookingVersion(version => version + 1), []);
  useEffect(() => {
    const disconnect = () => setOffline(true);
    const reconnect = () => {
      setOffline(false);
      if (record.booking_stage || record.booking_review) setLastVersion(null);
      else refreshBookings();
    };
    if (!navigator.onLine) disconnect();
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
    };
  }, [record.booking_stage, record.booking_review, refreshBookings]);
  const visits = useVisitHistory(record);
  const [unresolvedVisit, setUnresolvedVisit] = useState(false);
  const [visitEditorOpen, setVisitEditorOpen] = useState(false);
  const [closedVisit, setClosedVisit] = useState<string>();
  const bookingChange = useRef<{ appointmentId: string; revision: number }>();
  const reservationRevision = useRef(0);
  const [draft, setDraft] = useState<{ text: string; baseline: string | null } | null>(null);
  const conflictMessage =
    "This event changed. Compare the saved notes below with your draft before saving again.";
  const alert = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const visible = React.useContext(ModalVisibility);
  const [contactDraft, setContactDraft] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [section, setSection] = useState<EditableSection | "quote" | "loss" | "stage">();
  const quoteTarget = useRef<QuoteVersion>();
  const savedQuote = useRef<{ id: string; revision: number }>();
  const [outcome, setOutcome] = useState<string | null>(null);
  const [refresh, setRefresh] = useState<"ready" | "loading" | "failed">("ready");
  const [confirmed, setConfirmed] = useState(false);
  const pricingDirty = useRef(false);
  const editing = useRef(false);
  const [lastVersion, setLastVersion] = useState<number | null>(listVersion);
  const reading = useRef<AbortController>();
  useEffect(
    () => () => {
      reading.current?.abort();
      reading.current = undefined;
    },
    [],
  );

  useEffect(() => {
    if (section || refresh === "loading") return;
    if (refresh === "failed") {
      alert.current?.focus();
      alert.current?.scrollIntoView?.({ block: "center" });
    } else {
      const savedRow = savedQuote.current && document.getElementById("quote-" + savedQuote.current.id);
      if (savedRow) {
        savedRow.focus();
        savedRow.scrollIntoView?.({ block: "nearest" });
      } else if (trigger.current) {
        // The triggering action can disappear when the event stage changes.
        (trigger.current.isConnected ? trigger.current : heading.current)?.focus();
      }
      savedQuote.current = undefined;
      trigger.current = null;
    }
  }, [section, refresh]);

  // Keep all sections mounted during a refresh so their local state survives.
  const readLatest = useCallback(
    async (signal?: AbortSignal, minimumRevision = 0) => {
      try {
        const latest = await readEvent(client, record.id, signal);
        signal?.throwIfAborted();
        // RLS can hide the row instead of returning a permission error.
        if (!latest) throw Object.assign(Error("Missing event"), { code: "42501" });
        if (latest.revision < Math.max(minimumRevision, reservationRevision.current)) throw Error("Event still out of date");
        // A partial hold leaves the inquiry open. Suppress the visit warning
        // only if the revision confirmed by that save also closed the event.
        const change = bookingChange.current;
        if (change && latest.revision >= change.revision) {
          if (latest.revision === change.revision && latest.fully_confirmed)
            setClosedVisit(change.appointmentId);
          bookingChange.current = undefined;
        }
        refreshBookings();
        setRecord((current) => (latest.revision >= current.revision ? latest : current));
        return latest;
      } catch (cause) {
        if (
          cause &&
          typeof cause === "object" &&
          "code" in cause &&
          ["42501", "PGRST301", "PGRST303"].includes(String(cause.code))
        )
          void recheck();
        throw cause;
      }
    },
    [client, record.id, recheck, refreshBookings],
  );

  // The function editor owns its timeout, retry and Undo. A focus refresh
  // must not cancel the read that confirms a function change.
  async function onChanged(signal?: AbortSignal) {
    await readLatest(signal);
  }

  const reloadSection = useCallback(() => {
    setSection(undefined);
    setLastVersion(listVersion);
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const timer = setTimeout(() => controller.abort(), 30000);
    setRefresh("loading");
    function finish(status: "ready" | "failed") {
      clearTimeout(timer);
      if (reading.current !== controller) return;
      reading.current = undefined;
      setRefresh(status);
    }
    void readLatest(controller.signal, savedQuote.current?.revision).then(
      () => finish("ready"),
      () => finish("failed"),
    );
  }, [listVersion, readLatest]);

  const [leaveAfterSave, setLeaveAfterSave] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [notesFocused, setNotesFocused] = useState(false);
  // While someone is typing, other actions stay available. Leaving the field
  // starts the save, and the tap that left it waits for that save below.
  // An unsaved draft that isn't being edited or saved needs attention first.
  const notesLocked = draft !== null && !pending && !notesFocused;
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(timer);
  }, [saved]);
  const [ownerState, setOwnerState] = useState<EditingState>("closed");
  const [reminderState, setReminderState] = useState<EditingState>("closed");
  const assignment = section === "owner" ? ownerState : reminderState;
  // An inline completion, swipe or Undo can still be writing before the
  // record refresh starts. Keep another editor from opening on that revision.
  const writingReminder = reminderState === "pending";
  const editLocked = notesLocked || refresh !== "ready" || writingReminder;
  const canCheck = !offline && visible && refresh === "ready" && lastVersion === listVersion;
  const paused = refresh === "ready" && lastVersion !== listVersion && !!(contactsOpen || section || draft);
  const reservation = useReservationPanel({
    session, event: record, data: bookings, disabled: !canCheck || notesLocked || writingReminder || !!(record.booking_review || record.bookingUnverified),
    checking: visible && !offline && (refresh === "loading" ||
      (refresh === "ready" && lastVersion !== listVersion && !paused && bookings !== null)),
    onChanged(committed, revision) {
      if (committed && revision) {
        reservationRevision.current = Math.max(reservationRevision.current, revision);
        if (appointmentId && active)
          bookingChange.current = { appointmentId, revision };
      }
      refreshAfterEdit(committed);
    },
  });
  const reservationOpen = !!reservation.sheet;
  const [posts, setPosts] = useState(0);
  const onPosted = useCallback(() => setPosts((count) => count + 1), []);
  const [progress, setProgress] = useState<ProgressLeaveState>("clean");
  // Refresh on verified return. Keep an open editor on its original revision.
  useEffect(() => {
    // A retry can resume the same list version. Don't show the last
    // availability check or a sample transcript on an unverified return.
    if (!visible && (reservationOpen || bookings?.availability || process.env.CRM_CHAT_DEMO_ENABLED === "1")) {
      setLastVersion(null);
      return;
    }
    // A failed Booking read can itself trigger staff verification. Leave
    // the draft frozen until the rep explicitly asks for another read.
    if (reservationOpen && (refresh === "failed" || bookings === null)) return;
    if (
      contactsOpen ||
      section ||
      draft !== null ||
      refresh === "loading" ||
      (refresh === "failed" && lastVersion === null) ||
      lastVersion === listVersion
    )
      return;
    setConfirmed(false);
    reloadSection();
  }, [contactsOpen, section, draft, refresh, listVersion, lastVersion, reloadSection, visible, bookings, reservationOpen]);
  const notesText = draft?.text ?? record.notes ?? "";
  const notesField = useRef<HTMLTextAreaElement>(null);
  // When the final line wraps, keep the caret above the bottom of the panel.
  useEffect(() => {
    const field = notesField.current;
    if (field && field === document.activeElement && field.selectionStart === field.value.length)
      field.scrollIntoView?.({ block: "nearest" });
  }, [notesText]);
  const dirty = draft !== null && draft.text !== (record.notes ?? "");
  const saveBeforeLeaving = progress === "clean" && (pending || (dirty && !error));
  const mayLeave = useCallback(() => {
    if (saveBeforeLeaving) {
      setLeaveAfterSave(true);
      return false;
    }
    if (pending || writingReminder || progress === "posting") return false;
    if (progress === "clean") return !dirty || window.confirm("Discard unsaved notes?");
    const discard = dirty ? "Discard unsaved notes and the progress draft?" : "Discard the progress draft?";
    const warning = progress === "uncertain" ? "Your progress update may already be saved. " : "";
    return window.confirm(warning + discard);
  }, [dirty, pending, progress, writingReminder, saveBeforeLeaving]);
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (!(dirty || pending || contactDraft || section || progress !== "clean" || unresolvedVisit ||
        assignment === "dirty" || assignment === "pending")) return;
      if (
        section === "pricing" &&
        !unresolvedVisit &&
        !pricingDirty.current &&
        !editing.current &&
        progress === "clean"
      )
        return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    const restoreRoute = rememberRoute();
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      // The private document is detached during a staff check. The form
      // still owns its draft and any in-flight save while it is hidden.
      if (assignment !== "closed" || section === "owner") {
        const question = section === "owner" ? "Discard this owner change?" : "Discard unsaved reminder changes?";
        if (visible && assignment !== "pending" && (assignment !== "dirty" || window.confirm(question)))
          dismissAssignment();
        restoreRoute();
        return false;
      }
      if ((!visible && (contactDraft || section === "inquiry" || section === "pricing" || section === "quote" || reservationOpen ||
          visitEditorOpen || section === "loss" || section === "stage")) ||
          dismissBookingDialog() || dismissOutcome() || dismissSentQuote() || dismissDropdown() || dismissContactScreen()) {
        restoreRoute();
        return false;
      }
      if (section) {
        if (!editing.current) {
          if (section === "pricing" || section === "quote") reloadSection();
          else setSection(undefined);
        }
        restoreRoute();
        return false;
      }
      if (!dismissFunctionDialog() && !dismissVisitDialog() && mayLeave()) return true;
      // popstate has already moved the browser. Restore this entry on Cancel.
      restoreRoute();
      return false;
    });
    return () => {
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, pending, contactDraft, progress, mayLeave, router, section, reloadSection, unresolvedVisit, visitEditorOpen, assignment, visible, reservationOpen]);
  // Blur usually starts the write before the Back click. Wait for that
  // same write and navigate only after React has cleared the draft.
  const latestSave = useRef(save);
  latestSave.current = save;
  // Editors start from the revision they open on. A tap that ends a notes
  // edit is held until the save settles, then replayed on the new revision.
  // It is dropped if the control is locked, hidden or the record is reloading.
  const notesSaving = useRef(false);
  const hasDraft = useRef(false);
  hasDraft.current = draft !== null;
  // Keep the click's detail so gesture-aware rows can still ignore the end of a swipe.
  const [heldTap, setHeldTap] = useState<{ button: HTMLButtonElement; detail: number; at: number } | null>(null);
  useEffect(() => {
    function hold(event: MouseEvent) {
      const field = notesField.current;
      if (!field || !(event.target instanceof Element)) return;
      const button = event.target.closest("button");
      if (!button || !field.closest('[role="tabpanel"]')?.contains(button) || field.closest("section")?.contains(button))
        return;
      let held = notesSaving.current;
      // Some assistive technology clicks without moving focus. End the edit first.
      if (!held && hasDraft.current && document.activeElement === field) {
        field.blur();
        held = true;
      }
      if (!held) return;
      event.preventDefault();
      event.stopPropagation();
      setHeldTap({ button, detail: event.detail, at: Date.now() });
    }
    document.addEventListener("click", hold, true);
    return () => document.removeEventListener("click", hold, true);
  }, []);
  useEffect(() => {
    // Keep holding taps until React has committed the save's result.
    if (!pending) notesSaving.current = false;
  }, [pending]);
  // Leaving or a staff check discards a waiting tap rather than resuming it later.
  useEffect(() => {
    if (leaveAfterSave || !visible) setHeldTap(null);
  }, [leaveAfterSave, visible]);
  useEffect(() => {
    if (pending || !heldTap) return;
    setHeldTap(null);
    if (leaveAfterSave || !visible || refresh !== "ready" || lastVersion !== listVersion) return;
    const { button, detail, at } = heldTap;
    // A tap shouldn't act seconds after the rep made it, e.g. on a slow save.
    if (Date.now() - at > HELD_TAP_MS) return;
    if (!button.isConnected || button.disabled || button.closest("[hidden], [inert]")) return;
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail }));
  }, [pending, heldTap, leaveAfterSave, visible, refresh, lastVersion, listVersion]);
  // A staff check can detach the page without a blur event.
  useEffect(() => {
    if (!visible) setNotesFocused(false);
  }, [visible]);
  useEffect(() => {
    if (!leaveAfterSave || pending) return;
    if (!error && draft && visible) {
      void latestSave.current();
      return;
    }
    setLeaveAfterSave(false);
    if (saved && !draft && progress === "clean") back(mayLeave);
  }, [leaveAfterSave, pending, saved, draft, progress, back, mayLeave, error, visible]);

  async function save() {
    if (pending || draft === null || !visible) return;
    const notes = draft.text.trim() || null;
    if (notes === record.notes) {
      setDraft(null);
      setError("");
      setSaved(true);
      return;
    }
    // A function refresh can advance the record while a notes draft is open.
    // Only carry it forward silently if its original text still matches.
    if (record.notes !== draft.baseline) {
      setDraft({ ...draft, baseline: record.notes });
      setError(conflictMessage);
      return;
    }
    setPending(true);
    notesSaving.current = true;
    setError("");
    try {
      const {
        data: { session },
      } = await client.auth.getSession();
      if (!session || session.user.id !== staff.auth_user_id) {
        setError("Check your staff access before trying again.");
        void recheck();
        return;
      }
      const response = await fetch("/api/crm/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
        body: JSON.stringify({ id: record.id, revision: record.revision, notes }),
        // A hung save fails like any other, keeping the draft and dropping a held tap.
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 401 || response.status === 403) {
        recheck();
        setError("Check your staff access before trying again.");
        return;
      }
      if (response.status === 409 && (await response.json()).kind === "stale") {
        const latest = await readLatest();
        if (latest.notes === notes) {
          // A successful commit can outlive the first HTTP response. The
          // record was re-read, so don't replay a tap made on the old one.
          setHeldTap(null);
          setDraft(null);
          setSaved(true);
          return;
        }
        setDraft({ ...draft, baseline: latest.notes });
        setError(conflictMessage);
        return;
      }
      if (!response.ok) throw Error();
      const { revision } = await response.json();
      setRecord((current) => (revision >= current.revision ? { ...current, notes, revision } : current));
      setDraft(null);
      setSaved(true);
    } catch {
      setError("Couldn’t confirm the save. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }
  function refreshAfterEdit(committed: boolean) {
    setConfirmed(committed);
    setSaved(false);
    reloadSection();
  }
  function refreshDecision(change: DecisionChange) {
    if (section === "loss" && change !== "refresh" && appointmentId) setClosedVisit(appointmentId);
    const saved = section === "loss" ? "Marked as lost" : record.stage === "lost" ? "Inquiry reopened" : "Stage updated";
    setOutcome(change === "refresh" ? null : change === "replayed" ? "Earlier save confirmed" : saved);
    refreshAfterEdit(change !== "refresh");
  }
  function editQuote(button: HTMLButtonElement, quote?: QuoteVersion) {
    quoteTarget.current = quote;
    trigger.current = button;
    setSaved(false);
    setConfirmed(false);
    setSection("quote");
  }
  const edit = (key: EditableSection) => (
    <TextAction
      aria-label={key === "pricing" ? "Edit customer budget" : "Edit " + key}
      disabled={editLocked}
      onClick={(e) => {
        trigger.current = e.currentTarget;
        setSaved(false);
        setConfirmed(false);
        setSection(key);
      }}
    >
      Edit
    </TextAction>
  );
  const siteVisits = (
    <SiteVisits
      event={record}
      history={visits}
      appointmentId={appointmentId === closedVisit ? undefined : appointmentId}
      onChanged={refreshAfterEdit}
      onUnresolved={setUnresolvedVisit}
      onEditingChange={setVisitEditorOpen}
      disabled={editLocked}
    />
  );
  const availability = {
    closed: !active,
    bookingGuests: canCheck && bookings?.availability ? bookings.bookingGuests : undefined,
    linkedPeriods: canCheck && bookings?.availability ? bookings.linkedPeriods : undefined,
    actions: reservation.actions,
    onAction: reservation.onAction,
    data: offline ? "offline" as const
      : refresh === "failed" || bookings === null ? null
      : paused ? "paused" as const
      : canCheck && bookings ? bookings.availability ?? null : undefined,
    refresh: canCheck && bookings !== undefined
      ? !draft && !section && !pending && !writingReminder ? reloadSection : undefined
      : undefined,
  };
  return (
    <EventDetailsScreen
      titleRef={heading}
      outcomeDisabled={editLocked}
      onOutcome={(e) => {
        trigger.current = e.currentTarget;
        setOutcome(null);
        setConfirmed(false);
        setSaved(false);
        setSection("stage");
      }}
      event={record}
      owner={eventStaff(record)(record.owner_staff_id)}
      indicators={{
        quoteCount: record.quotes.length,
        quoteNeedsReview: record.quote_needs_review,
        visit: visits.indicator,
        ownerPhotoUrl: null,
      }}
      onOwner={active ? (e) => {
        trigger.current = e.currentTarget;
        setConfirmed(false);
        setSaved(false);
        setSection("owner");
      } : undefined}
      ownerDisabled={editLocked}
      revisionCheck={<EventRevisionCheck event={record} posts={posts} readLatest={readLatest} />}
      onReturnToDetails={() => {
        visits.reload();
        if (record.booking_stage && !draft && !section && !pending && !writingReminder) reloadSection();
        else refreshBookings();
      }}
      progress={(active) => (
        <ProgressUpdates
          event={record}
          active={active}
          staff={staff}
          client={client}
          recheck={recheck}
          readLatest={readLatest}
          onPosted={onPosted}
          onLeaveStateChange={setProgress}
        />
      )}
      onBack={() => {
        if (saveBeforeLeaving) setLeaveAfterSave(true);
        else back(mayLeave);
      }}
    >
      {refresh === "loading" && <p role="status">Refreshing event…</p>}
      {refresh === "failed" && (
        <div role="alert" ref={alert} tabIndex={-1}>
          <p>{confirmed && "Changes saved. "}Couldn’t refresh. Showing the previous record.</p>
          <Button onClick={reloadSection}>Try again</Button>
        </div>
      )}
      <OutcomeToast message={outcome} />
      {(record.booking_review || record.bookingUnverified) && (
        <div role="alert">
          <p>{record.bookingUnverified ? "Couldn’t reach Booking." : "Booking details need review."} Showing the last verified stage.</p>
          <Button tone="secondary" disabled={editLocked} onClick={reloadSection}>Refresh event</Button>
        </div>
      )}
      {active && record.owner.active === false && (
        <p role="status">This owner is inactive. Choose a new owner to continue follow-up.</p>
      )}
      {record.legacy_review && <p role="status">Review earlier stage changes and closed work in Progress updates.</p>}
      {record.stage === "lost" && record.loss && <LostDecision loss={record.loss} />}
      {section === "stage" && (
        <StageSheet
          event={record}
          onLost={() => setSection("loss")}
          onPending={(value) => {
            editing.current = value;
          }}
          onDismiss={() => setSection(undefined)}
          onChanged={refreshDecision}
        />
      )}
      {section === "loss" && (
        <QuoteOutcomeSheet
          event={record}
          onDismiss={() => setSection(undefined)}
          onPending={(value) => {
            editing.current = value;
          }}
          onChanged={refreshDecision}
        />
      )}
      {/* A visit opened directly from Today stays above the record while editing. */}
      {appointmentId && siteVisits}
      <SavedEventSummary
        event={record}
        contacts={
          <SavedContacts
            event={record}
            disabled={notesLocked || writingReminder}
            stale={refresh !== "ready"}
            checkingHistory={
              refresh !== "failed" && (!visible || lastVersion !== listVersion || refresh === "loading")
            }
            onDraftChange={setContactDraft}
            onEdit={(button) => {
              setContactsOpen(!!button);
              trigger.current = button;
              if (!button) return;
              setConfirmed(false);
              setSaved(false);
            }}
            onChanged={(committed) => {
              setContactsOpen(false);
              refreshAfterEdit(committed);
            }}
          />
        }
        pricing={
          <>
            <QuoteSummary
              quotes={record.quotes}
              history={record.previous_quotes}
              needsReview={record.quote_needs_review}
              disabled={editLocked}
              onEdit={editQuote}
            />
            <MarkQuoteSent
              onEdit={editQuote}
              event={record}
              disabled={editLocked}
              onChanged={(committed, button) => {
                trigger.current = button;
                refreshAfterEdit(committed);
              }}
            />
            <PricingSummary value={record} action={edit("pricing")} />
          </>
        }
        actions={{ inquiry: edit("inquiry") }}
        functions={
          <>
            <SavedFunctions
              event={record}
              client={client}
              authUserId={staff.auth_user_id}
              recheck={recheck}
              onChanged={onChanged}
              disabled={refresh !== "ready" || writingReminder || !bookings || !!(record.booking_review || record.bookingUnverified)}
              linked={bookings ? [
                ...bookings.covered,
                ...bookings.links.flatMap((link) => active && ended(link) ? [] : link.current),
              ] : undefined}
              availability={availability}
            />
            {reservation.notices}
          </>
        }
      />
      {reservation.sheet}
      <OriginalPhotos eventId={record.id} revision={record.revision} session={session} />
      {!appointmentId && siteVisits}
      {section === "quote" && (
        <QuoteDetails
          event={record}
          quote={quoteTarget.current}
          onDismiss={(refresh) => refresh ? reloadSection() : setSection(undefined)}
          onSaved={(id, revision) => {
            savedQuote.current = { id, revision };
            refreshAfterEdit(true);
          }}
          onPending={(value) => {
            editing.current = value;
          }}
        />
      )}
      {section === "pricing" && (
        <SavedPricing
          event={record}
          client={client}
          subject={staff.auth_user_id}
          recheck={recheck}
          onDismiss={() => setSection(undefined)}
          onChanged={refreshAfterEdit}
          onPending={(value) => {
            editing.current = value;
          }}
          onDirty={(value) => {
            pricingDirty.current = value;
          }}
        />
      )}
      {section === "owner" && (
        <OwnerEditor
          event={record}
          onEditingChange={setOwnerState}
          onDismiss={() => setSection(undefined)}
          onChanged={refreshAfterEdit}
        />
      )}
      {section && section !== "quote" && section !== "pricing" && section !== "owner" && section !== "loss" && section !== "stage" && (
        <SectionEditor
          key={section}
          section={section}
          event={record}
          onDismiss={() => setSection(undefined)}
          onReload={reloadSection}
          save={async (input) => {
            editing.current = true;
            try {
              const result = await saveSection(client, staff.auth_user_id, input);
              if (result === "denied") void recheck();
              if (result === "saved") setConfirmed(true);
              return result;
            } finally {
              editing.current = false;
            }
          }}
        />
      )}
      <ReviewSection
        title="Notes"
        action={
          <span className={s.saved} role="status">
            {pending ? "Saving…" : saved ? "Saved" : error ? "Not saved" : ""}
          </span>
        }
      >
        <div className={s.notesText} data-value={notesText}>
          <textarea
            ref={notesField}
            aria-label="Notes"
            placeholder="Add notes…"
            rows={1}
            value={notesText}
            disabled={!draft && (refresh !== "ready" || writingReminder)}
            readOnly={pending}
            onFocus={() => setNotesFocused(true)}
            onBlur={() => {
              setNotesFocused(false);
              if (!error) void save();
            }}
            onChange={(e) => {
              const text = e.currentTarget.value;
              setSaved(false);
              if (text === (record.notes ?? "")) {
                setDraft(null);
                setError("");
              } else {
                setDraft({ text, baseline: draft ? draft.baseline : record.notes });
              }
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
          <FiEdit2 aria-hidden />
        </div>
        {draft && error && (
          <>
            <p role="alert" className={s.notesError}>{error}</p>
            {(draft.baseline !== record.notes || error === conflictMessage) && (
              <p className={s.comparison}>
                <strong>Saved notes</strong>
                {record.notes || "No notes"}
              </p>
            )}
            <div className={s.notesActions}>
              <TextAction onClick={() => {
                setDraft(null);
                setError("");
              }}>
                Discard draft
              </TextAction>
              <Button onClick={save}>
                {error === conflictMessage ? "Save my notes" : "Retry save"}
              </Button>
            </div>
          </>
        )}
      </ReviewSection>
      <EventReminders
        arrival={arrival}
        event={record}
        disabled={notesLocked || refresh !== "ready" || lastVersion !== listVersion}
        onChanged={refreshAfterEdit}
        onEditingChange={setReminderState}
      />
    </EventDetailsScreen>
  );
}
