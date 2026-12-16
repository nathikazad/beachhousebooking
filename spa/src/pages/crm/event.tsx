import { BookingHandoff } from "../../components/crm/events/BookingHandoff";
import { isOpenStage } from "../../utils/lib/crm/contracts";
import { SavedFunctions, dismissFunctionDialog } from "../../components/crm/functions";
import { NextSteps } from "../../components/crm/follow-ups";
import { EventDetailsScreen } from "../../components/crm/events/EventDetailsScreen";
import { SectionEditor, type Section } from "../../components/crm/events/SectionEditor";
import { saveSection } from "../../components/crm/events/save";
import { openedFromEvents } from "../../components/crm/events/returnPosition";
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

export default function EventPage() {
  const router = useRouter();
  const id = router.query.id;
  const { client, staff } = useCrmSession();
  const load = useCallback(
    () =>
      typeof id === "string" && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
        ? getEvent(client, id)
        : Promise.resolve(null),
    [client, id],
  );
  const { result, reload } = useRead(load);
  const back = (mayReplace?: () => boolean) => {
    if (router.query.from === "events" && typeof id === "string" && openedFromEvents(staff.id, id))
      router.back();
    else if (!mayReplace || mayReplace())
      void router.replace(router.query.from === "today" ? "/crm" : "/crm/events");
  };
  if (router.isReady && result && "data" in result && result.data) {
    return <Details key={result.data.id} initial={result.data} back={back} />;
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

function Details({ initial, back }: { initial: EventRecord; back: (mayReplace: () => boolean) => void }) {
  const router = useRouter();
  const { client, staff, recheck } = useCrmSession();
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState<{ text: string; baseline: string | null } | null>(null);
  const conflictMessage =
    "This event changed. Compare the latest notes below with your draft before saving again.";
  const alert = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [handoff, setHandoff] = useState(false);
  const [section, setSection] = useState<Section>();
  const [refresh, setRefresh] = useState<"ready" | "loading" | "failed">("ready");
  const [confirmed, setConfirmed] = useState(false);
  const editing = useRef(false);

  useEffect(() => {
    if (section || refresh === "loading") return;
    if (refresh === "failed") {
      alert.current?.focus();
      alert.current?.scrollIntoView?.({ block: "center" });
    } else {
      trigger.current?.focus();
      trigger.current = null;
    }
  }, [section, refresh]);

  // Keep all sections mounted during a refresh so their local state survives.
  const readLatest = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const latest = await getEvent(client, record.id, signal);
        if (!latest) {
          await recheck();
          throw Error("Missing event");
        }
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
    [client, record.id, recheck],
  );

  // Each section owns its retry UI. A failed read must never repeat a write.
  const onChanged = useCallback(
    async (signal?: AbortSignal) => {
      await readLatest(signal);
    },
    [readLatest],
  );

  function reloadSection() {
    setSection(undefined);
    // The failure state below offers a read retry, never a repeat write.
    setRefresh("loading");
    void onChanged().then(
      () => setRefresh("ready"),
      () => setRefresh("failed"),
    );
  }

  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const dirty = draft !== null && draft.text !== (record.notes ?? "");
  const mayLeave = useCallback(
    () => !pending && (!dirty || window.confirm("Discard unsaved notes?")),
    [dirty, pending],
  );
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    if (dirty || pending || section) window.addEventListener("beforeunload", warn);
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      if (handoff) {
        setHandoff(false);
        history.forward();
        return false;
      }
      if (section) {
        if (!editing.current) setSection(undefined);
        history.forward();
        return false;
      }
      if (!dismissFunctionDialog() && mayLeave()) return true;
      // popstate has already moved the browser. Restore this entry on Cancel.
      history.forward();
      return false;
    });
    return () => {
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, pending, mayLeave, router, section, handoff]);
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
  const edit = (key: Section) => (
    <TextAction
      aria-label={"Edit " + key}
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
  return (
    <EventDetailsScreen
      event={record}
      owner={eventStaff(record)(record.owner_staff_id)}
      indicators={unknownIndicators}
      onBack={() => back(mayLeave)}
    >
      {refresh === "loading" && <p role="status">Refreshing event…</p>}
      {refresh === "failed" && (
        <div role="alert" ref={alert} tabIndex={-1}>
          <p>{confirmed && "Changes saved. "}Couldn’t refresh. Showing the previous record.</p>
          <Button onClick={reloadSection}>Try again</Button>
        </div>
      )}
      <SavedEventSummary
        event={record}
        actions={{ contact: edit("contact"), inquiry: edit("inquiry") }}
        functions={
          <>
            <SavedFunctions
              event={record}
              client={client}
              authUserId={staff.auth_user_id}
              recheck={recheck}
              onChanged={onChanged}
              disabled={refresh !== "ready"}
            />
            {isOpenStage(record.stage) && (
              <Button tone="secondary" disabled={refresh !== "ready"} onClick={() => setHandoff(true)}>
                Prepare a hold in Booking
              </Button>
            )}
            {handoff && (
              <BookingHandoff event={record} onChanged={onChanged} onDismiss={() => setHandoff(false)} />
            )}
          </>
        }
        nextSteps={
          <NextSteps
            event={record}
            disabled={draft !== null || refresh !== "ready"}
            onChanged={(saved) => {
              setConfirmed(saved);
              setSaved(false);
              reloadSection();
            }}
          />
        }
      />
      {section && (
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
