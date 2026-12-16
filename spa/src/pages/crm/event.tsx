import { PricingSummary } from "../../components/crm/pricing/PricingFields";
import { SavedPricing } from "../../components/crm/pricing/SavedPricing";
import { effectiveEstimate } from "../../utils/lib/crm/pricing";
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

type EditableSection = Section | "pricing";

function Details({ initial, back }: { initial: EventRecord; back: (mayReplace: () => boolean) => void }) {
  const router = useRouter();
  const { client, staff, recheck, listVersion } = useCrmSession();
  const [record, setRecord] = useState(initial);
  const alert = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [section, setSection] = useState<EditableSection>();
  const [refresh, setRefresh] = useState<"ready" | "loading" | "failed">("ready");
  const [confirmed, setConfirmed] = useState(false);
  const pricingDirty = useRef(false);
  const editing = useRef(false);
  const lastVersion = useRef(listVersion);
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
      trigger.current?.focus();
      trigger.current = null;
    }
  }, [section, refresh]);

  // Keep all sections mounted during a refresh so their local state survives.
  const onChanged = useCallback(async (): Promise<void> => {
    lastVersion.current = listVersion;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    const timer = setTimeout(() => controller.abort(), 30000);
    setRefresh("loading");
    try {
      const latest = await getEvent(client, record.id, controller.signal);
      if (reading.current !== controller) return;
      if (!latest) {
        void recheck();
        throw Error("Missing event");
      }
      setRecord(latest);
      setRefresh("ready");
    } catch (cause) {
      if (reading.current !== controller) return;
      if (
        cause &&
        typeof cause === "object" &&
        "code" in cause &&
        ["42501", "PGRST301", "PGRST303"].includes(String(cause.code))
      )
        void recheck();
      setRefresh("failed");
      throw cause;
    } finally {
      clearTimeout(timer);
      if (reading.current === controller) reading.current = undefined;
    }
  }, [listVersion, client, record.id, recheck]);

  const reloadSection = useCallback(() => {
    setSection(undefined);
    // The failure state below offers a read retry, never a repeat write.
    void onChanged().catch(() => {});
  }, [onChanged]);

  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  // Refresh on verified return. Keep an open editor on its original revision.
  useEffect(() => {
    if (section || draft !== null || refresh === "loading" || lastVersion.current === listVersion) return;
    setConfirmed(false);
    void onChanged().catch(() => {});
  }, [section, draft, refresh, listVersion, onChanged]);
  const dirty = draft !== null && draft !== (record.notes ?? "");
  const mayLeave = useCallback(
    () => !pending && (!dirty || window.confirm("Discard unsaved notes?")),
    [dirty, pending],
  );
  useEffect(() => {
    if (!dirty && !pending && !section) return;
    function warn(event: BeforeUnloadEvent) {
      if (section === "pricing" && !pricingDirty.current && !editing.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      if (section) {
        if (!editing.current) {
          if (section === "pricing") reloadSection();
          else setSection(undefined);
        }
        history.forward();
        return false;
      }
      if (mayLeave()) return true;
      // popstate has already moved the browser. Restore this entry on Cancel.
      history.forward();
      return false;
    });
    return () => {
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, pending, mayLeave, router, section, reloadSection]);
  async function save() {
    if (pending || draft === null) return;
    setPending(true);
    setError("");
    try {
      const {
        data: { session },
      } = await client.auth.getSession();
      if (!session || session.user.id !== staff.auth_user_id) return recheck();
      const notes = draft.trim() || null;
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
        const latest = await getEvent(client, record.id);
        if (!latest) throw Error();
        setRecord(latest);
        if (latest.notes === notes) {
          // A successful commit can outlive the first HTTP response.
          setDraft(null);
          setSaved(true);
          return;
        }
        setError("This event changed. Compare the latest notes below with your draft before saving again.");
        return;
      }
      if (!response.ok) throw Error();
      const { revision } = await response.json();
      setRecord({ ...record, notes, revision });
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
  return (
    <EventDetailsScreen
      event={record}
      owner={eventStaff(record)(record.owner_staff_id)}
      indicators={{
        ...unknownIndicators,
        estimatePaise: effectiveEstimate(record),
      }}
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
        pricing={
          <PricingSummary
            title="Budget and quotes"
            value={record}
            action={edit("pricing")}
            showNotes={false}
          />
        }
        nextSteps={
          <NextSteps
            event={record}
            disabled={draft !== null || refresh !== "ready"}
            onChanged={refreshAfterEdit}
          />
        }
        actions={{ contact: edit("contact"), inquiry: edit("inquiry"), function: edit("function") }}
      />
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
      {section && section !== "pricing" && (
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
                setDraft(record.notes ?? "");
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
              value={draft}
              disabled={pending}
              onChange={(e) => setDraft(e.target.value)}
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
