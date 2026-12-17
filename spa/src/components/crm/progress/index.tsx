import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FiArrowUp, FiFileText, FiMapPin } from "react-icons/fi";
import { presentActivity, type Activity } from "../../../utils/lib/crm/activity";
import { hasProgressText, PROGRESS_LIMIT } from "../../../utils/lib/crm/contracts";
import type { CrmRows } from "../../../utils/lib/crm/database.types";
import { readProgress, sendProgress } from "../../../utils/lib/crm/progress";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { Avatar, TextAction } from "../ui";
import s from "./progress.module.css";

export type ProgressLeaveState = "clean" | "draft" | "posting" | "uncertain";

type Props = {
  event: Pick<EventRecord, "id" | "contacts" | "follow_ups" | "revision">;
  active: boolean;
  client: SupabaseClient;
  staff: CrmRows["crm_staff"];
  recheck: () => Promise<boolean>;
  onPosted?: () => void;
  onLeaveStateChange?: (state: ProgressLeaveState) => void;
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

const postErrors = {
  changed: "Your earlier update was saved. Check the history before posting this text separately.",
  denied: "Check your staff access, then try again.",
  invalid: "Check your update and try again.",
  stale: "This event is no longer available. Your update wasn’t posted. Copy your draft before leaving.",
  uncertain: "Couldn’t confirm the update. Retry to check the same post.",
};

const limitLabel = PROGRESS_LIMIT.toLocaleString("en-IN");

function Composer({
  client,
  staff,
  eventId,
  recheck,
  refresh,
  onLeaveStateChange,
}: Pick<Props, "client" | "staff" | "recheck" | "onLeaveStateChange"> & {
  eventId: string;
  refresh: () => void;
}) {
  const [body, setBody] = useState("");
  const [wasTooLong, setWasTooLong] = useState(false);
  const [post, setPost] = useState<"idle" | "posting" | Awaited<ReturnType<typeof sendProgress>>>("idle");
  const countId = React.useId();
  const busy = post === "posting";
  const error = post === "idle" || post === "posting" || post === "saved" ? "" : postErrors[post];
  const hasText = hasProgressText(body);
  // Native maxLength silently drops the end of a paste before onChange sees it.
  const tooLong = body.length > PROGRESS_LIMIT;
  const canPost = hasText && !tooLong;
  // Erasing text doesn't resolve a failed request or discard its retry ID.
  const leaveState = post === "posting" || post === "uncertain" ? post : error || hasText ? "draft" : "clean";
  useLayoutEffect(() => {
    onLeaveStateChange?.(leaveState);
  }, [leaveState, onLeaveStateChange]);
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
    if (sending.current || !canPost) return;
    sending.current = true;
    setPost("posting");
    try {
      request.current ??= crypto.randomUUID();
      const result = await sendProgress(client, staff, {
        event_id: eventId,
        request_id: request.current,
        body: body.trim(),
      });
      if (!mounted.current) return;
      setPost(result);
      if (result === "saved" || result === "changed") {
        // An edited retry confirms the original post, not the new text.
        request.current = undefined;
        if (result === "saved") setBody("");
        refresh();
      } else if (result === "denied") void recheck();
    } catch {
      if (mounted.current) setPost("uncertain");
    } finally {
      sending.current = false;
    }
  }

  return (
    <form onSubmit={submit} className={s.form}>
      {error && <p role="alert">{error}</p>}
      <span role="status" className="sr-only">
        {tooLong && `Over the ${limitLabel}-character limit. Shorten your update to post.`}
        {wasTooLong && canPost && "Your update is within the character limit."}
        {post === "saved" && "Update saved"}
      </span>
      <p id={countId} className={s.count} data-invalid={tooLong}>
        {body.length.toLocaleString("en-IN")} of {limitLabel} characters
        {tooLong && ` · Remove ${(body.length - PROGRESS_LIMIT).toLocaleString("en-IN")}`}
      </p>
      <div className={s.composer}>
        <Portrait name={staff.display_name} />
        <textarea
          aria-label="Private update for staff"
          aria-describedby={countId}
          aria-invalid={tooLong}
          placeholder="Write an update…"
          rows={1}
          readOnly={busy}
          value={body}
          onChange={(e) => {
            setWasTooLong(tooLong);
            setBody(e.target.value);
            if (post === "saved") setPost("idle");
          }}
        />
        <button
          type="submit"
          disabled={busy || !canPost}
          aria-busy={busy}
          aria-label={busy ? "Posting update" : request.current && error ? "Retry update" : "Post update"}
        >
          <span aria-hidden>{busy ? "…" : <FiArrowUp />}</span>
        </button>
      </div>
    </form>
  );
}

function Panel({ event, staff, client, active, recheck, onLeaveStateChange, onPosted }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof readProgress>>>();
  const [failed, setFailed] = useState(false);
  const [savedAwaitingRefresh, setSavedAwaitingRefresh] = useState(false);
  const [reload, setReload] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const showLatest = useRef(true);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setFailed(false);
    readProgress(client, event.id, staff.id, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setSavedAwaitingRefresh(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setFailed(true);
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) {
          setData(undefined);
          void recheck();
        }
      });
    return () => controller.abort();
  }, [client, event.id, event.revision, active, staff.id, reload, recheck]);

  useLayoutEffect(() => {
    if (data && list.current && showLatest.current) {
      list.current.scrollTop = list.current.scrollHeight;
      showLatest.current = false;
    }
  }, [data]);

  const { contacts, follow_ups } = event;
  const timeline = React.useMemo(
    () => data && <Timeline entries={presentActivity({ contacts, follow_ups }, data.history, data.names)} />,
    [contacts, follow_ups, data],
  );

  return (
    <div className={s.panel}>
      {failed && (
        <div role="alert" className={s.message}>
          {savedAwaitingRefresh && "Update saved. "}Couldn’t load the latest updates.{" "}
          <TextAction onClick={() => setReload((n) => n + 1)}>Retry loading</TextAction>
        </div>
      )}
      <div className={s.list} ref={list} role="region" aria-label="Event history in India time" tabIndex={0}>
        {timeline ??
          (!failed && (
            <p role="status" className={s.message}>
              Loading updates…
            </p>
          ))}
      </div>
      <Composer
        client={client}
        eventId={event.id}
        staff={staff}
        recheck={recheck}
        onLeaveStateChange={onLeaveStateChange}
        refresh={() => {
          onPosted?.();
          setSavedAwaitingRefresh(true);
          showLatest.current = true;
          setReload((n) => n + 1);
        }}
      />
    </div>
  );
}

export const ProgressUpdates = React.memo(function ProgressUpdates(props: Props) {
  return <Panel key={props.event.id + ":" + props.staff.id} {...props} />;
});
