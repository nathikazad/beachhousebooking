import { ActiveFilters, FilterMenu, FilterEmpty, staffOptions, VisitNotice } from "./events/EventFilters";
import { useEventsView } from "./events/EventsView";
import { takeTimelinePosition } from "./events/returnPosition";
import { filterEvents, noFilters, selectionCount, type EventFilters } from "../../utils/lib/crm/eventFilters";
import { NoSearchMatches, useEventSearch } from "./events/EventSearch";
import { EventsTimeline } from "./events/EventsTimeline";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { TodayList } from "./follow-ups/TodayList";
import { useFocusFallback } from "./ui/useFocusFallback";
import { EmptyState } from "./ui/EmptyState";
import { FiCamera, FiClipboard, FiUser } from "react-icons/fi";
import {
  BottomNav,
  BottomSheet,
  Button,
  ChoiceCard,
  Header,
  MobileLayout,
  TextAction,
  type Destination,
} from "./ui";
import { indiaDate, staffLabel } from "../../utils/lib/crm/workspace";
import { useCrmSession } from "./session";
import { SaveConfirmation } from "./intake/SaveConfirmation";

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
  const { staff, signOut } = useCrmSession();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const navAdd = useRef<HTMLButtonElement>(null);
  useFocusFallback(adding, navAdd);
  const add = () => setAdding(true);
  const [account, setAccount] = useState(false);
  return (
    <MobileLayout
      ref={scroll}
      header={
        <Header
          title={tab === "today" ? "Today" : "Events"}
          actions={
            <>
              {tab === "today" && (
                <TextAction onClick={() => void router.push(paths.events)}>
                  <FiClipboard aria-hidden />
                  Team review
                </TextAction>
              )}
              <TextAction aria-label="Account" onClick={() => setAccount(true)}>
                {tab === "today" ? <FiUser aria-hidden /> : "Account"}
              </TextAction>
              {action}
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
      {tab === "events" && <SaveConfirmation staffId={staff.id} />}
      {typeof children === "function" ? children(add) : children}
      <BottomSheet title="Staff account" open={account} onDismiss={() => setAccount(false)}>
        <p>{staffLabel(staff.display_name)}</p>
        <Button tone="secondary" onClick={signOut}>
          Sign out
        </Button>
      </BottomSheet>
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
  const { filters, setFilters, selectedOwners } = useEventsView();
  const search = useEventSearch();
  const choices = useMemo(
    () => search.allEvents && staffOptions([
      ...selectedOwners.map((rep) => ({ ...rep, ownerPhotoUrl: null })),
      ...search.allEvents,
    ]),
    [search.allEvents, selectedOwners],
  );
  const result = useMemo(
    () => search.events && filterEvents(search.events, filters),
    [search.events, filters],
  );
  const count = result?.matches.length;
  const narrowed = search.active || selectionCount(filters) > 0;

  const emptyAdd = useRef<HTMLButtonElement>(null);
  const empty = !narrowed && search.allEvents?.length === 0;

  function apply(next: EventFilters) {
    takeTimelinePosition(staff.id);
    setFilters(next, search.allEvents);
    trigger.current?.focus({ preventScroll: true });
  }

  const controls = { filters, staff: choices, onApply: apply };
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
          <span className="sr-only" role="status">
            {narrowed && count !== undefined && (count === 1 ? "1 matching event" : count + " matching events")}
          </span>
          {!!result?.unavailable && <VisitNotice count={result.unavailable} />}
          <EventsTimeline
            scroll={scroll}
            staffId={staff.id}
            today={today}
            events={result?.matches}
            matchedNames={search.matchedNames}
            empty={
              search.active && !search.events?.length ? (
                <NoSearchMatches clear={search.clear} />
              ) : (
                <FilterEmpty onReset={() => apply(noFilters)} unavailable={!!result?.unavailable} />
              )
            }
            failed={search.failed}
            retry={search.retry}
          />
        </>
      )}
    </Shell>
  );
}
