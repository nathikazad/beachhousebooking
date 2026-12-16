import { useRouter } from "next/router";
import { useCallback, useState } from "react";
import { getEvent, type EventRecord } from "@/utils/lib/crm/reads";
import { staffLabel } from "@/utils/lib/crm/workspace";
import { useCrmSession } from "@/components/crm/session";
import { useRead } from "@/components/crm/useRead";
import {
  Button,
  Header,
  MobileLayout,
  ReviewRow,
  ReviewSection,
  TextAction,
  TextAreaField,
} from "@/components/crm/ui";
import s from "@/components/crm/workspace.module.css";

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
  return (
    <MobileLayout header={<Header title="Event details" onBack={() => void router.push("/crm/events")} />}>
      {!router.isReady || !result ? (
        <p role="status">Loading…</p>
      ) : "failed" in result ? (
        <>
          <p role="alert">Couldn’t load this event.</p>
          <Button onClick={reload}>Try again</Button>
        </>
      ) : result.data ? (
        <Details key={result.data.id} initial={result.data} />
      ) : (
        <p role="alert">Event unavailable. Go back to Events to choose another.</p>
      )}
    </MobileLayout>
  );
}

function Details({ initial }: { initial: EventRecord }) {
  const { client, staff, recheck } = useCrmSession();
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const loadOwner = useCallback(async () => {
    const { data, error } = await client
      .from("crm_staff")
      .select("display_name")
      .eq("id", record.owner_staff_id)
      .single();
    if (error) throw error;
    return staffLabel(data.display_name);
  }, [client, record.owner_staff_id]);
  const { result } = useRead(loadOwner);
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
      if (response.status === 409) {
        const latest = await getEvent(client, record.id);
        if (!latest) throw Error();
        setRecord(latest);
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
    <>
      <ReviewSection title={record.contacts[0].person.full_name}>
        <ReviewRow label="Owner" value={result && "data" in result ? result.data : "—"} />
        {record.functions.map((f) => (
          <ReviewRow key={f.id} label={f.name} value={f.event_date ?? "Date pending"} />
        ))}
      </ReviewSection>
      <ReviewSection
        title="Event notes"
        action={
          draft === null ? (
            <TextAction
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
    </>
  );
}
