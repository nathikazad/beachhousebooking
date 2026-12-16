import React, { ReactNode, useCallback, useState } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import { FiCamera, FiUser } from "react-icons/fi";
import {
  BottomNav,
  BottomSheet,
  Button,
  ChoiceCard,
  Header,
  MobileLayout,
  TextAction,
  Avatar,
  type Destination,
} from "./ui";
import { listEvents, staffLabel } from "../../utils/lib/crm/workspace";
import { TodayList } from "./follow-ups/TodayList";
import { useCrmSession } from "./session";
import { SaveConfirmation } from "./intake/SaveConfirmation";
import { useRead } from "./useRead";
import s from "./workspace.module.css";

const paths = { today: "/crm", events: "/crm/events" };
export function Workspace({ tab }: { tab: Destination }) {
  const session = useCrmSession();
  const { staff, signOut } = session;
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [account, setAccount] = useState(false);
  return (
    <MobileLayout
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
          <Events />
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

function LoadStatus({ failed, reload }: { failed: boolean; reload: () => void }) {
  return failed ? (
    <>
      <p role="alert">Couldn’t load this list. Check your connection.</p>
      <Button onClick={reload}>Try again</Button>
    </>
  ) : (
    <p role="status">Loading…</p>
  );
}
function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={s.empty}>
      <h2>{title}</h2>
      <p className={s.muted}>{children}</p>
    </section>
  );
}

const dateLabel = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Date(value).toLocaleDateString("en-IN", { ...options, timeZone: "Asia/Kolkata" });
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
function Events() {
  const { client, listVersion } = useCrmSession();
  const load = useCallback(() => listEvents(client), [client]);
  const { result, reload } = useRead(load, listVersion);
  if (!result || "failed" in result) return <LoadStatus failed={!!result} reload={reload} />;
  if (!result.data.length)
    return (
      <Empty title="No events yet">
        Inquiries saved by anyone on your team will appear here. Tap + to add an event.
      </Empty>
    );
  let previous = "";
  return (
    <section className={s.group}>
      {result.data.map((event) => {
        const date = event.functions[0]?.event_date;
        const month = date ? dateLabel(date, { month: "long", year: "numeric" }) : "Date pending";
        const heading = month !== previous;
        previous = month;
        return (
          <React.Fragment key={event.id}>
            {heading && <h2>{month}</h2>}
            <Link className={s.row} href={"/crm/event?id=" + event.id + "&from=events"}>
              <span className={s.date}>
                {date ? date.slice(-2) : "–"}
                <small>{date && dateLabel(date, { weekday: "short" })}</small>
              </span>
              <span>
                <strong>{event.contacts[0]?.person.full_name}</strong>
                <small>{event.functions.map((f) => f.name).join(", ")}</small>
                <small>
                  {event.stage.replace("_", " ")} · {staffLabel(event.owner.display_name)}
                </small>
              </span>
              <Avatar initials={initials(staffLabel(event.owner.display_name))} />
            </Link>
          </React.Fragment>
        );
      })}
    </section>
  );
}
