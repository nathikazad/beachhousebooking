import { ReopenSheet } from "../../components/crm/reopen";
import type { DecisionChange } from "../../components/crm/outcomes/submit";
import { QuoteOutcomeSheet, LostDecision, OutcomeToast, dismissOutcome } from "../../components/crm/outcomes";
import { Bookings, dismissBookingDialog, useBookingLinks } from "../../components/crm/bookings/Bookings";
import { useReservationPanel } from "../../components/crm/bookings/useReservationPanel";
import { MarkQuoteSent, dismissSentQuote } from "../../components/crm/quote-sent";
import { SiteVisits, dismissVisitDialog, useVisitHistory } from "../../components/crm/visits";
import { ModalVisibility } from "../../components/crm/ui/feedback";
import { BookingHandoff } from "../../components/crm/events/BookingHandoff";
import { isOpenStage } from "../../utils/lib/crm/contracts";
import { ended } from "../../utils/lib/crm/bookingLinks";
import { dismissContactScreen } from "../../components/crm/contacts/controls";
import { SavedContacts } from "../../components/crm/contacts";
import { OriginalPhotos } from "../../components/crm/photos/OriginalPhotos";
import { ProgressUpdates, type ProgressLeaveState } from "../../components/crm/progress";
import { dismissQuoteDialog, findOpenQuoteDialog } from "../../components/crm/quotes/QuoteOptionForm";
import { PricingSummary } from "../../components/crm/pricing/PricingFields";
import { SavedPricing } from "../../components/crm/pricing/SavedPricing";
import { effectiveEstimate } from "../../utils/lib/crm/pricing";
import { SavedFunctions, dismissFunctionDialog } from "../../components/crm/functions";
import { OwnerEditor } from "../../components/crm/events/OwnerEditor";
import { LatestUpdates } from "../../components/crm/progress/LatestUpdates";
import { dismissAssignment } from "../../components/crm/follow-ups/Assignment";
import { NextSteps, type EditingState } from "../../components/crm/follow-ups";
import { EventDetailsScreen } from "../../components/crm/events/EventDetailsScreen";
import { SectionEditor, type Section } from "../../components/crm/events/SectionEditor";
import { saveSection } from "../../components/crm/events/save";
import { openedFromEvents, openedFromToday } from "../../components/crm/events/returnPosition";
import { useRouter } from "next/router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { unknownIndicators } from "../../utils/lib/crm/timeline";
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
  TextAreaField,
} from "../../components/crm/ui";
import s from "../../components/crm/workspace.module.css";

function routeId(value: string | string[] | undefined) {
  return typeof value === "string" && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

export default function EventPage() {
  const router = useRouter();
  const id = routeId(router.query.id);
  const appointmentId = router.query.from === "today" ? routeId(router.query.appointment) : undefined;
  const { client, staff } = useCrmSession();
  const load = useCallback(() => (id ? getEvent(client, id) : Promise.resolve(null)), [client, id]);
  const { result, reload } = useRead(load);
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
    return <Details key={result.data.id} initial={result.data} appointmentId={appointmentId} back={back} />;
  }
  return (
    <MobileLayout header={<Header title="Event details" onBack={() => back()} />}>
      {!router.isReady || !result ? (
        <p role="status">Loading…</p>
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
  initial,
  appointmentId,
  back,
}: {
  initial: EventRecord;
  appointmentId?: string;
  back: (mayReplace: () => boolean) => void;
}) {
  const router = useRouter();
  const session = useCrmSession();
  const { client, staff, recheck, listVersion } = session;
  const [record, setRecord] = useState(initial);
  const [bookingVersion, setBookingVersion] = useState(0);
  const bookings = useBookingLinks(session, record, bookingVersion);
  const [offline, setOffline] = useState(false);
  const refreshBookings = useCallback(() => setBookingVersion(version => version + 1), []);
  useEffect(() => {
    const disconnect = () => setOffline(true);
    const reconnect = () => {
      setOffline(false);
      refreshBookings();
    };
    if (!navigator.onLine) disconnect();
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
    };
  }, [refreshBookings]);
  const visits = useVisitHistory(record);
  const [unresolvedVisit, setUnresolvedVisit] = useState(false);
  const [visitEditorOpen, setVisitEditorOpen] = useState(false);
  const [closedVisit, setClosedVisit] = useState<string>();
  const bookingChange = useRef<{ appointmentId: string; revision: number }>();
  const reservationRevision = useRef(0);
  const [draft, setDraft] = useState<{ text: string; baseline: string | null } | null>(null);
  const conflictMessage =
    "This event changed. Compare the latest notes below with your draft before saving again.";
  const alert = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const visible = React.useContext(ModalVisibility);
  const [handoff, setHandoff] = useState<"open" | "suspended">();
  const [contactDraft, setContactDraft] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [section, setSection] = useState<EditableSection | "loss" | "reopen">();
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
    if (section || handoff || refresh === "loading") return;
    if (refresh === "failed") {
      alert.current?.focus();
      alert.current?.scrollIntoView?.({ block: "center" });
    } else {
      if (trigger.current) {
        // A newly lost or converted inquiry no longer has a handoff button.
        (trigger.current.isConnected ? trigger.current : heading.current)?.focus();
      }
      trigger.current = null;
    }
  }, [section, refresh, handoff]);

  // Keep all sections mounted during a refresh so their local state survives.
  const readLatest = useCallback(
    async (signal?: AbortSignal, minimumRevision = 0) => {
      try {
        const latest = await getEvent(client, record.id, signal);
        signal?.throwIfAborted();
        // RLS can hide the row instead of returning a permission error.
        if (!latest) throw Object.assign(Error("Missing event"), { code: "42501" });
        if (latest.revision < Math.max(minimumRevision, reservationRevision.current)) throw Error("Event still out of date");
        // A Booking save may only link a function. Suppress the visit warning
        // only if the revision confirmed by that save also closed the event.
        const change = bookingChange.current;
        if (change && latest.revision >= change.revision) {
          if (latest.revision === change.revision && latest.stage === "converted")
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
    void readLatest(controller.signal).then(
      () => finish("ready"),
      () => finish("failed"),
    );
  }, [listVersion, readLatest]);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [assignment, setAssignment] = useState<EditingState>("closed");
  const canCheck = !offline && visible && refresh === "ready" && lastVersion === listVersion;
  const reservation = useReservationPanel({
    session, event: record, data: bookings, disabled: !canCheck || draft !== null,
    onChanged(committed, revision) {
      if (committed && revision) {
        reservationRevision.current = Math.max(reservationRevision.current, revision);
        if (appointmentId && isOpenStage(record.stage))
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
    // A retry after failed staff verification can restore the private tree
    // without advancing listVersion. Don't expose the old handoff on return.
    if (handoff && !visible) {
      setHandoff("suspended");
      return;
    }
    // Either read can trigger staff verification. Resume a failed handoff
    // at Try again, even if verification also advanced the list version.
    if (handoff && (refresh === "failed" || bookings === null)) {
      if (handoff === "suspended") setHandoff("open");
      return;
    }
    if (handoff === "suspended") {
      setHandoff("open");
      reloadSection();
      return;
    }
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
  }, [contactsOpen, section, draft, refresh, listVersion, lastVersion, reloadSection, handoff, visible, bookings, reservationOpen]);
  const dirty = draft !== null && draft.text !== (record.notes ?? "");
  const mayLeave = useCallback(() => {
    if (pending || progress === "posting") return false;
    if (progress === "clean") return !dirty || window.confirm("Discard unsaved notes?");
    const discard = dirty ? "Discard unsaved notes and the progress draft?" : "Discard the progress draft?";
    const warning = progress === "uncertain" ? "Your progress update may already be saved. " : "";
    return window.confirm(warning + discard);
  }, [dirty, pending, progress]);
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (!(dirty || pending || contactDraft || section || progress !== "clean" || unresolvedVisit ||
        assignment === "dirty" || assignment === "pending")) return;
      if (
        section === "pricing" &&
        !findOpenQuoteDialog() &&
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
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      if (handoff) {
        setHandoff(undefined);
        history.forward();
        return false;
      }
      // The private document is detached during a staff check. The form
      // still owns its draft and any in-flight save while it is hidden.
      if (assignment !== "closed" || section === "owner") {
        const question = section === "owner" ? "Discard this owner change?" : "Discard unsaved follow-up changes?";
        if (visible && assignment !== "pending" && (assignment !== "dirty" || window.confirm(question)))
          dismissAssignment();
        history.forward();
        return false;
      }
      if ((!visible && (reservationOpen || visitEditorOpen || section === "loss" || section === "reopen")) ||
          dismissBookingDialog() || dismissOutcome() || dismissSentQuote() || dismissContactScreen()) {
        history.forward();
        return false;
      }
      if (section) {
        if (!dismissQuoteDialog() && !editing.current) {
          if (section === "pricing") reloadSection();
          else setSection(undefined);
        }
        history.forward();
        return false;
      }
      if (!dismissFunctionDialog() && !dismissVisitDialog() && mayLeave()) return true;
      // popstate has already moved the browser. Restore this entry on Cancel.
      history.forward();
      return false;
    });
    return () => {
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, pending, contactDraft, progress, mayLeave, router, section, reloadSection, handoff, unresolvedVisit, visitEditorOpen, assignment, visible, reservationOpen]);
  async function save() {
    if (pending || draft === null) return;
    // A function refresh can advance the record while a notes draft is open.
    // Only carry it forward silently if its original text still matches.
    if (record.notes !== draft.baseline) {
      setDraft({ ...draft, baseline: record.notes });
      setError(conflictMessage);
      return;
    }
    setPending(true);
    setError("");
    try {
      const {
        data: { session },
      } = await client.auth.getSession();
      if (!session || session.user.id !== staff.auth_user_id) return recheck();
      const notes = draft.text.trim() || null;
      const response = await fetch("/api/crm/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
        body: JSON.stringify({ id: record.id, revision: record.revision, notes }),
      });
      if (response.status === 401 || response.status === 403) {
        recheck();
        setError("Check your staff access before trying again.");
        return;
      }
      if (response.status === 409 && (await response.json()).kind === "stale") {
        const latest = await readLatest();
        if (latest.notes === notes) {
          // A successful commit can outlive the first HTTP response.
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
    const saved = section === "reopen" ? "Inquiry reopened" : "Marked as lost";
    setOutcome(change === "refresh" ? null : change === "replayed" ? "Earlier save confirmed" : saved);
    refreshAfterEdit(change !== "refresh");
  }
  const edit = (key: EditableSection) => (
    <TextAction
      aria-label={key === "pricing" ? "Edit budget and quote" : "Edit " + key}
      disabled={draft !== null || refresh !== "ready"}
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
      disabled={draft !== null || refresh !== "ready"}
    />
  );
  const availability = {
    linkedPeriods: canCheck && bookings?.availability ? bookings.linkedPeriods : undefined,
    actions: reservation.actions,
    onAction: reservation.onAction,
    data: offline ? "offline" as const
      : refresh === "failed" || bookings === null ? null
      : canCheck && bookings ? bookings.availability ?? null : undefined,
    refresh: canCheck && bookings !== undefined
      ? bookings === null && !draft ? reloadSection : refreshBookings
      : undefined,
  };
  return (
    <EventDetailsScreen
      titleRef={heading}
      outcomeDisabled={draft !== null || refresh !== "ready"}
      onOutcome={isOpenStage(record.stage) ? (e) => {
        trigger.current = e.currentTarget;
        setOutcome(null);
        setConfirmed(false);
        setSaved(false);
        setSection("loss");
      } : undefined}
      event={record}
      owner={eventStaff(record)(record.owner_staff_id)}
      indicators={{
        ...unknownIndicators,
        visit: visits.indicator,
        estimatePaise: effectiveEstimate(record),
      }}
      onOwner={isOpenStage(record.stage) ? (e) => {
        trigger.current = e.currentTarget;
        setConfirmed(false);
        setSaved(false);
        setSection("owner");
      } : undefined}
      ownerDisabled={draft !== null || refresh !== "ready"}
      review={(active) => (
        <>
          {/* Keep this placement for the entire targeted visit. Moving the
              section on tab changes would remount the form and shift focus. */}
          {appointmentId && siteVisits}
          <NextSteps
            event={record}
            disabled={draft !== null || refresh !== "ready" || lastVersion !== listVersion}
            onChanged={refreshAfterEdit}
            onEditingChange={setAssignment}
          />
          {active && <LatestUpdates event={record} posts={posts} readLatest={readLatest} />}
        </>
      )}
      onReturnToDetails={() => {
        visits.reload();
        refreshBookings();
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
      onBack={() => back(mayLeave)}
    >
      {!handoff && refresh === "loading" && <p role="status">Refreshing event…</p>}
      {!handoff && refresh === "failed" && (
        <div role="alert" ref={alert} tabIndex={-1}>
          <p>{confirmed && "Changes saved. "}Couldn’t refresh. Showing the previous record.</p>
          <Button onClick={reloadSection}>Try again</Button>
        </div>
      )}
      <OutcomeToast message={outcome} />
      {record.stage === "lost" && record.loss && (
        <LostDecision
          loss={record.loss}
          action={
            <TextAction
              disabled={draft !== null || refresh !== "ready"}
              onClick={(e) => {
                trigger.current = e.currentTarget;
                setOutcome(null);
                setConfirmed(false);
                setSaved(false);
                setSection("reopen");
              }}
            >
              Reopen
            </TextAction>
          }
        />
      )}
      {section === "reopen" && (
        <ReopenSheet
          event={record}
          readLatest={readLatest}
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
      <SavedEventSummary
        event={record}
        contacts={
          <SavedContacts
            event={record}
            disabled={draft !== null}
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
            <PricingSummary
              title="Budget and quotes"
              value={record}
              action={edit("pricing")}
              showNotes={false}
            />
            <MarkQuoteSent
              event={record}
              disabled={draft !== null || refresh !== "ready"}
              onChanged={(committed, button) => {
                trigger.current = button;
                refreshAfterEdit(committed);
              }}
            />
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
              disabled={refresh !== "ready" || !bookings}
              linked={bookings?.links.flatMap(link => isOpenStage(record.stage) && ended(link) ? [] : link.current)}
              availability={availability}
              removal={reservation.removal}
            />
            {!bookings?.actions && isOpenStage(record.stage) && (
              <Button
                tone="secondary"
                disabled={draft !== null || refresh !== "ready"}
                onClick={(e) => {
                  trigger.current = e.currentTarget;
                  setConfirmed(false);
                  setHandoff("open");
                  reloadSection();
                }}
              >
                Prepare a hold in Booking
              </Button>
            )}
            {bookings?.actions ? reservation.notices : <Bookings
              event={record}
              session={session}
              data={bookings}
              disabled={draft !== null || refresh !== "ready"}
              onChanged={(committed) => {
                // bookings/request accepts a save only at the submitted revision + 1.
                if (committed && appointmentId && isOpenStage(record.stage))
                  bookingChange.current = { appointmentId, revision: record.revision + 1 };
                refreshAfterEdit(committed);
              }}
            />}
          </>
        }
      />
      {reservation.sheet}
      {handoff && (
        <BookingHandoff
          event={record}
          bookings={
            handoff === "suspended" || refresh === "loading" ? undefined :
              refresh === "failed" ? null : bookings
          }
          onRetry={reloadSection}
          onDismiss={() => setHandoff(undefined)}
        />
      )}
      <OriginalPhotos eventId={record.id} revision={record.revision} session={session} />
      {!appointmentId && siteVisits}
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
          onEditingChange={setAssignment}
          onDismiss={() => setSection(undefined)}
          onChanged={refreshAfterEdit}
        />
      )}
      {section && section !== "pricing" && section !== "owner" && section !== "loss" && section !== "reopen" && (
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
        title="Event notes"
        action={
          draft === null ? (
            <TextAction
              disabled={refresh !== "ready"}
              onClick={() => {
                setDraft({ text: record.notes ?? "", baseline: record.notes });
                setSaved(false);
              }}
            >
              Edit notes
            </TextAction>
          ) : undefined
        }
      >
        {draft !== null && (
          <>
            <TextAreaField
              label="Your notes"
              value={draft.text}
              disabled={pending}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            />
            {error && <p role="alert">{error}</p>}
          </>
        )}
        <p className={s.notes}>{record.notes || "No notes yet"}</p>
        {saved && <p role="status">Notes saved</p>}
      </ReviewSection>
      {draft !== null && (
        <>
          <Button pending={pending} onClick={save}>
            Save notes
          </Button>
          <Button
            tone="secondary"
            disabled={pending}
            onClick={() => {
              setDraft(null);
              setError("");
            }}
          >
            Cancel
          </Button>
        </>
      )}
    </EventDetailsScreen>
  );
}
