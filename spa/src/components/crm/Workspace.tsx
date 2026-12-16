import { useEventSearch } from "./events/EventSearch";
import { EventsTimeline } from "./events/EventsTimeline";
import { listTimeline } from "../../utils/lib/crm/timeline";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { TodayList } from "./follow-ups/TodayList";
import { FiCamera, FiUser } from "react-icons/fi";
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
import { useRead } from "./useRead";

const paths = { today: "/crm", events: "/crm/events" };
export function Workspace({ tab }: { tab: Destination }) {
  const session = useCrmSession();
  const { staff, signOut } = session;
  const router = useRouter();
  const scroll = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const [account, setAccount] = useState(false);
  return (
    <MobileLayout
      ref={scroll}
      header={
        <Header
          title={tab === "today" ? "Today" : "Events"}
          actions={<TextAction onClick={() => setAccount(true)}>Account</TextAction>}
        />
      }
      bottom={
        <BottomNav
          active={tab}
          onNavigate={(next) => {
            if (next !== tab) void router.push(paths[next]);
          }}
          onAdd={() => setAdding(true)}
        />
      }
    >
      {tab === "today" ? (
        <TodayList session={session} />
      ) : (
        <>
          <SaveConfirmation staffId={staff.id} />
          <Events scroll={scroll} />
        </>
      )}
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
  const [paper, setPaper] = useState(false);
  const router = useRouter();
  return (
    <BottomSheet open title="New event" onDismiss={close}>
      <ChoiceCard
        icon={<FiCamera aria-hidden />}
        title="Scan a paper form"
        description="What to check on the form"
        onClick={() => setPaper(true)}
      />
      <ChoiceCard
        icon={<FiUser aria-hidden />}
        title="Enter details"
        description="For a call, WhatsApp or walk-in"
        onClick={() => void router.push(tab === "today" ? "/crm/new?from=today" : "/crm/new")}
      />
      <p role="status">
        {paper ? "Keep both sides of the form together. Check the form number, phone and event date." : null}
      </p>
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
function Events({ scroll }: { scroll: React.RefObject<HTMLDivElement> }) {
  const { client, staff, listVersion } = useCrmSession();
  const today = useIndiaDate();
  const load = useCallback(() => listTimeline(client, staff.id), [client, staff.id]);
  const { result, reload } = useRead(load, listVersion);
  const search = useEventSearch(result && "data" in result ? result.data : undefined);
  const failed = !!result && "failed" in result;
  return (
    <>
      {search.controls}
      <EventsTimeline
        scroll={scroll}
        staffId={staff.id}
        today={today}
        events={search.events}
        matchedNames={search.matchedNames}
        empty={search.empty}
        failed={failed || search.failed}
        retry={failed ? reload : search.retry}
      />
    </>
  );
}
