import React, { useCallback } from "react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { readProgress } from "../../../utils/lib/crm/progress";
import { presentActivity } from "../../../utils/lib/crm/activity";
import { useCrmSession } from "../session";
import { useRead } from "../useRead";
import { ReviewSection, TextAction } from "../ui";
import s from "./progress.module.css";

export function LatestUpdates({ event }: { event: EventRecord }) {
  const { client, staff, listVersion } = useCrmSession();
  const load = useCallback(
    async (signal: AbortSignal) => readProgress(client, event.id, staff.id, signal, "recent"),
    [client, event.id, staff.id],
  );
  const { result, reload } = useRead(load, event.revision + "/" + listVersion);
  const data = result && "data" in result && result.data;
  return (
    <ReviewSection title="Latest updates">
      {!result ? (
        <p role="status">Loading recent activity…</p>
      ) : !data ? (
        <p role="alert">
          Couldn’t load recent activity. <TextAction onClick={reload}>Retry updates</TextAction>
        </p>
      ) : !data.history.length ? (
        <p>No updates yet.</p>
      ) : (
        presentActivity(event, data.history, data.names)
          .reverse()
          .map(({ id, actor, content, at, day, time }) => (
            <div key={id} className={s.recent}>
              <time dateTime={at}>
                {day} · {time} IST
              </time>
              <p>
                {content.type === "note" ? (
                  <>
                    <strong>{actor}</strong> · {content.body}
                  </>
                ) : (
                  <>
                    <strong>{content.title}</strong> · {content.description}
                  </>
                )}
              </p>
            </div>
          ))
      )}
    </ReviewSection>
  );
}
