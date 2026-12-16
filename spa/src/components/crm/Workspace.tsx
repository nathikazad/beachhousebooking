import React, { ReactNode, useCallback, useEffect, useState } from "react";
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
import {
  indiaDate,
  listEvents,
  listReminders,
  staffLabel,
  groupReminders,
} from "../../utils/lib/crm/workspace";
import { useCrmSession } from "./session";
import { useEventSearch } from "./events/EventSearch";
import { useRead } from "./useRead";
import s from "./workspace.module.css";

const paths = { today: "/crm", events: "/crm/events" };
export function Workspace({ tab }: { tab: Destination }) {
  const { staff, signOut } = useCrmSession();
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
      {tab === "today" ? <Today /> : <Events />}
      <BottomSheet title="Staff account" open={account} onDismiss={() => setAccount(false)}>
        <p>{staffLabel(staff.display_name)}</p>
        <Button tone="secondary" onClick={signOut}>
          Sign out
        </Button>
      </BottomSheet>
      {adding && <NewEvent close={() => setAdding(false)} />}
    </MobileLayout>
  );
}

function NewEvent({ close }: { close: () => void }) {
  const [guide, setGuide] = useState<"paper" | "manual">();
  return (
    <BottomSheet open title="New event" onDismiss={close}>
      <p className={s.muted}>Event entry isn’t available yet. Choose a checklist to prepare an inquiry.</p>
      <ChoiceCard
        icon={<FiCamera aria-hidden />}
        title="Scan a paper form"
        description="What to check on the form"
        onClick={() => setGuide("paper")}
      />
      <ChoiceCard
        icon={<FiUser aria-hidden />}
        title="Enter details"
        description="For a call, WhatsApp or walk-in"
        onClick={() => setGuide("manual")}
      />
      <p role="status">
        {guide === "paper"
          ? "Keep both sides of the form together. Check the form number, phone and event date."
          : guide === "manual"
            ? "Note the customer’s name, mobile number, function and date. Agree who will follow up and when."
            : null}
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
function Today() {
  const { client, staff, listVersion } = useCrmSession();
  const [today, setToday] = useState(() => indiaDate(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setToday(indiaDate(new Date())), 30000);
    return () => clearInterval(timer);
  }, []);
  const load = useCallback(() => listReminders(client, staff.id, today), [client, staff.id, today]);
  const { result, reload } = useRead(load, listVersion);
  if (!result || "failed" in result) return <LoadStatus failed={!!result} reload={reload} />;
  const groups = groupReminders(result.data, today);
  return (
    <>
      <p className={s.muted}>{dateLabel(today, { weekday: "long", day: "numeric", month: "long" })}</p>
      {!result.data.length && (
        <Empty title="You’re all caught up">
          No overdue work or follow-ups due today. Open Events to see the team’s inquiries.
        </Empty>
      )}
      {Object.entries(groups).map(
        ([title, items]) =>
          items.length > 0 && (
            <section key={title} className={s.group}>
              <h2 data-urgent={title === "Overdue"}>{title}</h2>
              {items.map((item) => {
                const name = item.recipient.person.full_name;
                return (
                  <Link
                    className={s.row}
                    key={item.id}
                    href={"/crm/event?id=" + item.event_id + "&from=today"}
                  >
                    <Avatar initials={initials(name)} />
                    <span>
                      <strong>{name}</strong>
                      <small>{item.event.functions.map((f) => f.name).join(", ")}</small>
                      {item.note || item.action.replace("_", " ")}
                    </span>
                    <small data-urgent={title === "Overdue"}>
                      {title === "Overdue"
                        ? dateLabel(item.due_at, { day: "numeric", month: "short" })
                        : new Date(item.due_at).toLocaleTimeString("en-IN", {
                            hour: "numeric",
                            minute: "2-digit",
                            timeZone: "Asia/Kolkata",
                          })}
                    </small>
                  </Link>
                );
              })}
            </section>
          ),
      )}
    </>
  );
}
function Events() {
  const { client, listVersion } = useCrmSession();
  const load = useCallback(() => listEvents(client), [client]);
  const { result, reload } = useRead(load, listVersion);
  const search = useEventSearch(result && "data" in result ? result.data : undefined);
  const failed = !!result && "failed" in result;
  return (
    <>
      {search.controls}
      {failed || search.failed || !search.events ? (
        <LoadStatus failed={failed || search.failed} reload={failed ? reload : search.retry} />
      ) : (
        search.empty ?? <EventRows events={search.events} matchedNames={search.matchedNames} />
      )}
    </>
  );
}

function EventRows({ events, matchedNames }: {
  events: Awaited<ReturnType<typeof listEvents>>;
  matchedNames?: Map<string, string[]>;
}) {
  if (!events.length)
    return (
      <Empty title="No events yet">
        Inquiries saved by anyone on your team will appear here. Tap + for the inquiry checklist.
      </Empty>
    );
  let previous = "";
  return (
    <section className={s.group}>
      {events.map((event) => {
        const matches = matchedNames?.get(event.id);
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
                {matches && matches.length > 0 && <small>Matched contact · {matches.join(", ")}</small>}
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
