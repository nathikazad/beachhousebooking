import React, { useCallback, useMemo, useRef } from "react";
import { FiSearch } from "react-icons/fi";
import { searchEvents } from "../../../utils/lib/crm/eventSearch";
import { listSearchContacts } from "../../../utils/lib/crm/searchContacts";
import { useCrmSession } from "../session";
import { useRead } from "../useRead";
import { IconButton, TextAction } from "../ui";
import { useEventQuery } from "./EventsView";
import s from "./search.module.css";

export function useEventSearch<T extends { id: string }>(events: T[] | undefined) {
  const { client, staff, listVersion } = useCrmSession();
  const [query, setQuery] = useEventQuery();
  const active = !!query.trim();
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(
    () => (active ? listSearchContacts(client, staff.id) : Promise.resolve(undefined)),
    [active, client, staff.id],
  );
  const { result, reload } = useRead(load, listVersion);
  const contacts = result && "data" in result ? result.data : undefined;
  const matches = useMemo(() => {
    if (!events || (active && !contacts)) return;
    return searchEvents(events, contacts ?? [], query);
  }, [active, contacts, events, query]);

  function clear() {
    setQuery("");
    input.current?.focus();
  }

  const count = matches?.events.length;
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
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) clear();
        }}
      />
      {query && <IconButton icon="close" label="Clear search" onClick={clear} />}
      <span className="sr-only" role="status">
        {active && count !== undefined && (count === 1 ? "1 matching event" : count + " matching events")}
      </span>
    </div>
  );
  const empty =
    active && !!events?.length && count === 0 ? (
      <div className={s.empty}>
        <h2>No matching events</h2>
        <p>Try another name or phone number.</p>
        <TextAction onClick={clear}>Reset search</TextAction>
      </div>
    ) : undefined;

  return {
    controls,
    empty,
    events: matches?.events,
    matchedNames: matches?.matchedNames,
    failed: active && !!result && "failed" in result,
    retry: reload,
  };
}
