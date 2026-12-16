import { useRouter } from "next/router";
import React, { useCallback, useEffect, useState } from "react";
import { getEvent, type EventRecord } from "../../utils/lib/crm/reads";
import { SavedFunctions, dismissFunctionDialog } from "../../components/crm/functions";
import { SavedEventSummary } from "../../components/crm/intake/Review";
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
  const { client } = useCrmSession();
  const load = useCallback(
    () =>
      typeof id === "string" && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
        ? getEvent(client, id)
        : Promise.resolve(null),
    [client, id],
  );
  const { result, reload } = useRead(load);
  const back = () => void router.replace(router.query.from === "today" ? "/crm" : "/crm/events");
  if (router.isReady && result && "data" in result && result.data) {
    return <Details key={result.data.id} initial={result.data} back={back} />;
  }
  return (
    <MobileLayout header={<Header title="Event details" onBack={back} />}>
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

function Details({ initial, back }: { initial: EventRecord; back: () => void }) {
  const router = useRouter();
  const { client, staff, recheck } = useCrmSession();
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState<{ text: string; baseline: string | null } | null>(null);
  const conflictMessage =
    "This event changed. Compare the latest notes below with your draft before saving again.";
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
    if (dirty || pending) window.addEventListener("beforeunload", warn);
    router.beforePopState(({ as }) => {
      if (as === router.asPath || (!dismissFunctionDialog() && mayLeave())) return true;
      // popstate has already moved the browser. Restore this entry on Cancel.
      history.forward();
      return false;
    });
    return () => {
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, pending, mayLeave, router]);
  async function refresh() {
    const latest = await getEvent(client, record.id).catch((cause) => {
      if (["42501", "PGRST301", "PGRST303"].includes(cause?.code)) void recheck();
      throw cause;
    });
    if (!latest) {
      await recheck();
      throw Error("Event unavailable");
    }
    setRecord((current) => (latest.revision >= current.revision ? latest : current));
    return latest;
  }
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
        const latest = await refresh();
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
  return (
    <MobileLayout
      header={
        <Header
          title="Event details"
          onBack={() => {
            if (mayLeave()) back();
          }}
        />
      }
    >
      <SavedEventSummary
        event={record}
        functions={
          <SavedFunctions
            event={record}
            authUserId={staff.auth_user_id}
            client={client}
            recheck={recheck}
            onChanged={async () => {
              await refresh();
            }}
          />
        }
      />
      <ReviewSection
        title="Event notes"
        action={
          draft === null ? (
            <TextAction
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
    </MobileLayout>
  );
}
