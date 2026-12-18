import { ActiveFilters, FilterMenu, FilterEmpty, staffOptions, VisitNotice } from "./events/EventFilters";
import { useEventsView } from "./events/EventsView";
import { takeTimelinePosition } from "./events/returnPosition";
import { filterEvents, noFilters, selectionCount, type EventFilters } from "../../utils/lib/crm/eventFilters";
import { LostInquiries, NoSearchMatches, useEventSearch } from "./events/EventSearch";
import { EventsTimeline } from "./events/EventsTimeline";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { TodayList } from "./follow-ups/TodayList";
import { useFocusFallback } from "./ui/useFocusFallback";
import { EmptyState } from "./ui/EmptyState";
import { FiCamera, FiUser } from "react-icons/fi";
import {
  BottomNav,
  BottomSheet,
  ChoiceCard,
  Header,
  MobileLayout,
  type Destination,
} from "./ui";
import { indiaDate } from "../../utils/lib/crm/workspace";
import { Account } from "./Account";
import { useCrmSession } from "./session";

const paths = { today: "/crm", events: "/crm/events" };
export function Workspace({ tab }: { tab: Destination }) {
  const session = useCrmSession();
  const scroll = useRef<HTMLDivElement>(null);
  return tab === "events" ? (
    <Events />
  ) : (
    <Shell tab="today" scroll={scroll}>
      <TodayList session={session} scroll={scroll} />
    </Shell>
  );
}

function Shell({
  tab,
  scroll,
  action,
  children,
}: {
  tab: Destination;
  scroll?: React.RefObject<HTMLDivElement>;
  action?: React.ReactNode;
  children: React.ReactNode | ((add: () => void) => React.ReactNode);
}) {
  const { staff } = useCrmSession();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const navAdd = useRef<HTMLButtonElement>(null);
  useFocusFallback(adding, navAdd);
  const add = () => setAdding(true);
  return (
    <MobileLayout
      ref={scroll}
      header={
        <Header
          title={tab === "today" ? "Today" : "Events"}
          actions={
            <>
              {action}
              <Account />
            </>
          }
        />
      }
      bottom={
        <BottomNav
          active={tab}
          onNavigate={(next) => {
            if (next !== tab) void router.push(paths[next]);
          }}
          addRef={navAdd}
          onAdd={add}
        />
      }
    >
      {typeof children === "function" ? children(add) : children}
      {adding && <NewEvent tab={tab} close={() => setAdding(false)} />}
    </MobileLayout>
  );
}

function NewEvent({ tab, close }: { tab: Destination; close: () => void }) {
  const router = useRouter();
  return (
    <BottomSheet open title="New event" onDismiss={close}>
      <ChoiceCard
        icon={<FiCamera aria-hidden />}
        title="Scan a paper form"
        description="Check the details before saving."
        onClick={() => void router.push(tab === "today" ? "/crm/new?from=today&scan=1" : "/crm/new?scan=1")}
      />
      <ChoiceCard
        icon={<FiUser aria-hidden />}
        title="Enter details"
        description="For a call, WhatsApp or walk-in"
        onClick={() => void router.push(tab === "today" ? "/crm/new?from=today" : "/crm/new")}
      />
    </BottomSheet>
  );
}

function useIndiaDate() {
  const [today, setToday] = useState(() => indiaDate(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setToday(indiaDate(new Date())), 30000);
    return () => clearInterval(timer);
  }, []);
  return today;
}
function Events() {
  const { staff } = useCrmSession();
  const today = useIndiaDate();
  const scroll = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { query, filters, setFilters, selectedOwners } = useEventsView();
  const search = useEventSearch();
  const choices = useMemo(
    () => search.allEvents && staffOptions([
      ...selectedOwners.map((rep) => ({ ...rep, ownerPhotoUrl: null })),
      ...search.allEvents,
    ]),
    [search.allEvents, selectedOwners],
  );
  const narrowed = search.active || selectionCount(filters) > 0;
  const result = useMemo(() => {
    if (!search.events) return;
    const visible = filterEvents(search.events, filters);
    // Count exactly what the shortcut would show. Keep it available
    // without a search when every inquiry is Lost.
    const offerLost = !filters.stage.length && (search.active || (!narrowed && !visible.matches.length));
    const lostOnly: EventFilters = { ...filters, stage: ["lost"] };
    const hidden = offerLost ? filterEvents(search.events, lostOnly).matches.length : 0;
    return { ...visible, hidden, lostOnly };
  }, [search.events, search.active, narrowed, filters]);
  const count = result?.matches.length;

  const emptyAdd = useRef<HTMLButtonElement>(null);
  const empty = !narrowed && search.allEvents?.length === 0;

  function apply(next: EventFilters) {
    takeTimelinePosition(staff.id);
    setFilters(next, search.allEvents);
    trigger.current?.focus({ preventScroll: true });
  }

  const controls = { filters, staff: choices, onApply: apply };
  const noMatches = search.active && !search.events?.length ? (
    <NoSearchMatches clear={search.clear} />
  ) : (
    <FilterEmpty onReset={() => apply(noFilters)} unavailable={!!result?.unavailable} />
  );
  const lostOffer = result && result.hidden > 0 && (
    <LostInquiries
      count={result.hidden}
      query={query.trim()}
      withResults={!!count}
      onShow={() => apply(result.lostOnly)}
    />
  );
  return (
    <Shell
      tab="events"
      scroll={scroll}
      action={
        <FilterMenu
          {...controls}
          trigger={trigger}
          empty={empty}
          emptyAdd={emptyAdd}
          onOpen={() => takeTimelinePosition(staff.id)}
          events={search.events}
          retry={search.failed ? search.retry : undefined}
        />
      }
    >
      {empty ? (
        (add) => <EmptyState tab="events" actionRef={emptyAdd} onAction={add} />
      ) : (
        <>
          {search.controls}
          <ActiveFilters {...controls} />
          <span className="sr-only" role="status" aria-atomic="true">
            {narrowed && count !== undefined && (
              <span>{count === 1 ? "1 matching event" : count + " matching events"}</span>
            )}
            {!!result?.hidden && (
              <> {narrowed && "in this list. "}{result.hidden} lost {result.hidden === 1 ? "inquiry" : "inquiries"} hidden.</>
            )}
          </span>
          {!!result?.unavailable && <VisitNotice count={result.unavailable} />}
          {lostOffer}
          <EventsTimeline
            scroll={scroll}
            staffId={staff.id}
            today={today}
            events={result?.matches}
            matchedNames={search.matchedNames}
            empty={lostOffer ? null : noMatches}
            failed={search.failed}
            retry={search.retry}
          />
        </>
      )}
    </Shell>
  );
}
