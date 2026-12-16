import React, { useCallback, useMemo, useRef } from "react";
import { FiSearch } from "react-icons/fi";
import { searchEvents } from "../../../utils/lib/crm/eventSearch";
import { listSearchContacts } from "../../../utils/lib/crm/searchContacts";
import { listTimeline } from "../../../utils/lib/crm/timeline";
import { useCrmSession } from "../session";
import { useRead } from "../useRead";
import { IconButton, TextAction } from "../ui";
import { useEventsView } from "./EventsView";
import { takeTimelinePosition } from "./returnPosition";
import s from "./search.module.css";

export function useEventSearch() {
  const { client, staff, listVersion } = useCrmSession();
  const { query, setQuery } = useEventsView();
  const active = !!query.trim();
  const input = useRef<HTMLInputElement>(null);

  // Refresh together when entering search, returning or retrying. Further typing
  // only changes the local match. Clearing drops contacts and rechecks the list.
  const load = useCallback(
    async (signal: AbortSignal) => {
      const events = await listTimeline(client, staff.id, signal);
      if (!events.length) return null;
      if (!active) return { events, contacts: [] };
      const contacts = await listSearchContacts(client, staff.id, signal);
      // A primary correction between the two reads must not show the old name.
      const primary = new Map(
        contacts.filter((c) => c.is_primary).map((c) => [c.event_id, c.person.full_name]),
      );
      return {
        events: events.map((event) => {
          const full_name = primary.get(event.id);
          return full_name && full_name !== event.contacts[0].person.full_name
            ? { ...event, contacts: [{ person: { full_name } }] }
            : event;
        }),
        contacts,
      };
    },
    [active, client, staff.id],
  );
  const { result, reload } = useRead(load, listVersion);
  const data = result && "data" in result ? result.data : undefined;
  const matches = useMemo(() => {
    if (data === undefined) return;
    return searchEvents(data?.events ?? [], data?.contacts ?? [], query);
  }, [data, query]);

  function change(value: string) {
    // A new search takes precedence over a delayed return from details.
    takeTimelinePosition(staff.id);
    setQuery(value);
  }
  function clear() {
    change("");
    input.current?.focus();
  }

  const controls = (
    <div className={s.search}>
      <FiSearch aria-hidden />
      <input
        ref={input}
        type="search"
        aria-label="Search name or phone"
        placeholder="Search name or phone"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        value={query}
        onFocus={() => takeTimelinePosition(staff.id)}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) clear();
        }}
      />
      {query && <IconButton icon="close" label="Clear search" onClick={clear} />}
    </div>
  );

  return {
    controls,
    active,
    clear,
    allEvents: data === null ? matches?.events : data?.events,
    events: matches?.events,
    matchedNames: active ? matches?.matchedNames : undefined,
    failed: !!result && "failed" in result,
    retry: reload,
  };
}

export function NoSearchMatches({ clear }: { clear: () => void }) {
  return (
    <div className={s.empty}>
      <h2>No matching events</h2>
      <p>Try another name or phone number.</p>
      <TextAction onClick={clear}>Reset search</TextAction>
    </div>
  );
}
