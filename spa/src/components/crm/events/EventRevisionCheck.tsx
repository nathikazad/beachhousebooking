import React, { useCallback } from "react";
import { readEventRevision, type EventRecord } from "../../../utils/lib/crm/reads";
import { useCrmSession } from "../session";
import { useRead } from "../useRead";
import { TextAction } from "../ui";

type Props = {
  event: EventRecord;
  posts: number;
  readLatest: (signal: AbortSignal, minimumRevision: number) => Promise<EventRecord>;
};

// A transfer may have committed since the record loaded. Check only its
// revision here. The Progress tab owns reading and displaying history.
export function EventRevisionCheck({ event, posts, readLatest }: Props) {
  const { client, listVersion } = useCrmSession();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const revision = await readEventRevision(client, event.id, signal);
      signal.throwIfAborted();
      if (revision > event.revision) await readLatest(signal, revision);
    },
    [client, event.id, event.revision, readLatest],
  );
  const { result, reload } = useRead(load, listVersion + "/" + posts);
  if (!result || !("failed" in result)) return null;
  return (
    <p role="alert">
      Couldn’t check for changes. <TextAction onClick={reload}>Retry check</TextAction>
    </p>
  );
}
