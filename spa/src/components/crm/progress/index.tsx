import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FiArrowUp, FiFileText, FiMapPin } from "react-icons/fi";
import { presentActivity, type Activity } from "../../../utils/lib/crm/activity";
import { PROGRESS_LIMIT } from "../../../utils/lib/crm/contracts";
import type { CrmRows } from "../../../utils/lib/crm/database.types";
import { readProgress, sendProgress } from "../../../utils/lib/crm/progress";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { Avatar, TextAction } from "../ui";
import s from "./progress.module.css";

type Props = {
  event: Pick<EventRecord, "id" | "contacts" | "follow_ups" | "revision">;
  active: boolean;
  client: SupabaseClient;
  staff: CrmRows["crm_staff"];
  recheck: () => Promise<boolean>;
};

function Portrait({ name }: { name: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("");
  return (
    <span className={s.portrait}>
      <Avatar initials={initials.toUpperCase()} />
    </span>
  );
}

function Timeline({ entries }: { entries: Activity[] }) {
  if (!entries.length) return <p className={s.message}>No updates yet.</p>;
  return (
    <ol className={s.timeline}>
      {entries.map(({ id, day, time, at, content, actor }, index) => (
        <li key={id}>
          {entries[index - 1]?.day !== day && <h2 className={s.day}>{day}</h2>}
          <div className={s.row}>
            <div className={s.marker} aria-hidden>
              {content.type === "note" ? (
                <Portrait name={actor} />
              ) : content.visit ? (
                <span className={s.visit}>
                  <FiMapPin />
                </span>
              ) : (
                <span>
                  <FiFileText />
                </span>
              )}
            </div>
            <div>
              <div className={s.heading}>
                <strong>{content.type === "note" ? actor : content.title}</strong>
                <time dateTime={at} title="India time">
                  {time}
                </time>
              </div>
              {content.type === "note" ? (
                <p>{content.body}</p>
              ) : (
                <p className={s.change}>{content.description}</p>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Composer({
  client,
  staff,
  eventId,
  recheck,
  refresh,
}: Pick<Props, "client" | "staff" | "recheck"> & {
  eventId: string;
  refresh: () => void;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const request = useRef<string>();
  const sending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || !body.trim()) return;
    sending.current = true;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      request.current ??= crypto.randomUUID();
      const result = await sendProgress(client, staff, {
        event_id: eventId,
        request_id: request.current,
        body: body.trim(),
      });
      if (!mounted.current) return;
      switch (result) {
        case "saved":
          request.current = undefined;
          setBody("");
          setSaved(true);
          refresh();
          break;
        case "changed":
          // The original did commit. Never silently post an edited retry as a second note.
          request.current = undefined;
          setError("Your earlier update was saved. Check the history before posting this text separately.");
          refresh();
          break;
        case "denied":
          setError("Check your staff access, then try again.");
          void recheck();
          break;
        case "invalid":
          setError("Check your update and try again.");
          break;
        default:
          setError("Couldn’t confirm the update. Retry to check the same post.");
      }
    } catch {
      if (mounted.current) setError("Couldn’t confirm the update. Retry to check the same post.");
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={s.form}>
      {error && <p role="alert">{error}</p>}
      <span role="status" className="sr-only">
        {saved && "Update saved"}
      </span>
      <div className={s.composer}>
        <Portrait name={staff.display_name} />
        <textarea
          aria-label="Private update for staff"
          placeholder="Write an update…"
          rows={1}
          maxLength={PROGRESS_LIMIT}
          readOnly={busy}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            setSaved(false);
          }}
        />
        <button
          type="submit"
          disabled={busy || !body.trim()}
          aria-busy={busy}
          aria-label={busy ? "Posting update" : request.current && error ? "Retry update" : "Post update"}
        >
          <span aria-hidden>{busy ? "…" : <FiArrowUp />}</span>
        </button>
      </div>
    </form>
  );
}

function Panel({ event, staff, client, active, recheck }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof readProgress>>>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const showLatest = useRef(true);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setFailed(false);
    readProgress(client, event.id, staff.id)
      .then((result) => {
        if (current) setData(result);
      })
      .catch((error) => {
        if (!current) return;
        setFailed(true);
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) {
          setData(undefined);
          void recheck();
        }
      });
    return () => {
      current = false;
    };
  }, [client, event.id, event.revision, active, staff.id, reload, recheck]);

  useLayoutEffect(() => {
    if (data && list.current && showLatest.current) {
      list.current.scrollTop = list.current.scrollHeight;
      showLatest.current = false;
    }
  }, [data]);

  return (
    <div className={s.panel}>
      {failed && (
        <div role="alert" className={s.message}>
          Couldn’t load the latest updates.{" "}
          <TextAction onClick={() => setReload((n) => n + 1)}>Retry loading</TextAction>
        </div>
      )}
      <div className={s.list} ref={list} role="region" aria-label="Event history in India time" tabIndex={0}>
        {data ? (
          <Timeline entries={presentActivity(event, data.history, data.names)} />
        ) : (
          !failed && (
            <p role="status" className={s.message}>
              Loading updates…
            </p>
          )
        )}
      </div>
      <Composer
        client={client}
        eventId={event.id}
        staff={staff}
        recheck={recheck}
        refresh={() => {
          showLatest.current = true;
          setReload((n) => n + 1);
        }}
      />
    </div>
  );
}

export function ProgressUpdates(props: Props) {
  return <Panel key={props.event.id + ":" + props.staff.id} {...props} />;
}
