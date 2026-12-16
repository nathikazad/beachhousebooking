import { useRouter } from "next/router";
import React, { useCallback, useEffect, useState } from "react";
import { getEvent, type EventRecord } from "../../utils/lib/crm/reads";
import { SavedPricing } from "../../components/crm/pricing/SavedPricing";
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
  const [refresh, setRefresh] = useState<"ready" | "loading" | "failed">("ready");
  async function refreshPricing() {
    setRefresh("loading");
    setSaved(false);
    try {
      const updated = await getEvent(client, record.id);
      if (!updated) {
        void recheck();
        setRefresh("failed");
        return;
      }
      setRecord(updated);
      setRefresh("ready");
    } catch {
      setRefresh("failed");
    }
  }
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const dirty = draft !== null && draft !== (record.notes ?? "");
  const mayLeave = useCallback(
    () => !pending && (!dirty || window.confirm("Discard unsaved notes?")),
    [dirty, pending],
  );
  useEffect(() => {
    if (!dirty && !pending) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    router.beforePopState(({ as }) => {
      if (as === router.asPath || mayLeave()) return true;
      // popstate has already moved the browser. Restore this entry on Cancel.
      history.forward();
      return false;
    });
    return () => {
      router.beforePopState(() => true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, pending, mayLeave, router]);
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
        pricing={
          <SavedPricing
            event={record}
            client={client}
            subject={staff.auth_user_id}
            router={router}
            recheck={recheck}
            onChanged={refreshPricing}
            disabled={draft !== null || refresh !== "ready"}
            notesBelow
          />
        }
      />
      {refresh === "loading" && <p role="status">Refreshing event…</p>}
      {refresh === "failed" && (
        <>
          <p role="alert">These details may be out of date. Reload to see the latest changes.</p>
          <Button onClick={refreshPricing}>Reload event</Button>
        </>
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
    </MobileLayout>
  );
}
