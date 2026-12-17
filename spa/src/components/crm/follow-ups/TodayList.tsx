import { useRouter } from "next/router";
import { EmptyState } from "../ui/EmptyState";
import Link from "next/link";
import { listOwnerAppointments, type TodayAppointment } from "../../../utils/lib/crm/appointments";
import React, { useEffect, useState } from "react";
import { Avatar, Button } from "../ui";
import {
  belongsOnToday,
  dayEnd,
  groupToday,
  india,
  listToday,
  type Reminder,
} from "../../../utils/lib/crm/today";
import { Editor, type SavedFollowUp } from "./Editor";
import { useCompletionFocus } from "./useCompletionFocus";
import { useVisitReturn } from "./useVisitReturn";
import { actionName, context, type Session } from "./model";
import s from "./work.module.css";

type Work = Reminder | TodayAppointment;
function dueTime(row: Work) {
  return "scheduled_at" in row ? row.scheduled_at : row.due_at;
}
function promise(row: Work) {
  const action =
    "scheduled_at" in row
      ? "Scheduled visit"
      : row.action === "visit"
        ? "Visit reminder"
        : actionName(row.action);
  if (!row.note) return action;
  const note = row.note.toLowerCase();
  return note === action.toLowerCase() || note.startsWith(action.toLowerCase() + " ")
    ? row.note
    : action + " · " + row.note;
}

function accessDenied(result: PromiseSettledResult<unknown>) {
  if (result.status !== "rejected") return false;
  return ["42501", "PGRST301", "PGRST303"].includes(String(result.reason?.code));
}

function useToday({ client, staff, recheck, listVersion }: Session) {
  const [items, setItems] = useState<Reminder[]>();
  const [appointments, setAppointments] = useState<TodayAppointment[]>();
  const [read, setRead] = useState<{ end: number; failed: boolean }>();
  const [version, setVersion] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const end = dayEnd(now);
  const work: Work[] = [
    ...(items ?? []),
    ...(appointments ?? []).filter((row) => dayEnd(new Date(row.scheduled_at)) === end),
  ];
  const groups = groupToday(
    work.sort((a, b) => Date.parse(dueTime(a)) - Date.parse(dueTime(b))),
    now,
  );
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), Math.max(0, groups.wakeAt - Date.now()));
    return () => clearTimeout(timer);
  }, [groups.wakeAt]);
  useEffect(() => {
    let latest = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      clearTimeout(timer);
      const id = ++latest;
      if (document.hidden) return;
      const at = new Date();
      setNow(at);
      const [reminders, visits] = await Promise.allSettled([
        listToday(client, staff.id, at),
        listOwnerAppointments(client, staff.id, at),
      ]);
      if (id !== latest) return;
      setRead({
        end: dayEnd(at),
        failed: reminders.status === "rejected" || visits.status === "rejected",
      });
      if (accessDenied(reminders) || accessDenied(visits)) {
        setItems(undefined);
        setAppointments(undefined);
        void recheck();
      } else {
        if (reminders.status === "fulfilled") setItems(reminders.value);
        if (visits.status === "fulfilled") setAppointments(visits.value);
      }
      if (id === latest) timer = setTimeout(refresh, 15000);
    }
    void refresh();

    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      latest++;
      clearTimeout(timer);

      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [client, staff.id, recheck, version, listVersion, end]);
  return {
    now,
    items,
    groups,
    failed: read?.end === end && read.failed,
    loaded: read?.end === end && !read.failed && !!items,
    reload: (receipt?: SavedFollowUp) => {
      const command = receipt?.command;
      // A confirmed move or completion must disappear even if the next
      // read fails. Preserve siblings and verify an empty day on the server.
      if (
        receipt &&
        command &&
        command.operation !== "add" &&
        (command.operation === "complete" || !belongsOnToday(command.item, staff.id, new Date()))
      ) {
        setItems((rows) => {
          // A replay can confirm an older handoff after the reminder has already come back.
          const remaining = rows?.filter(
            (row) => row.id !== command.work_id || row.event.revision > receipt.revision,
          );
          return remaining?.length ? remaining : undefined;
        });
      }
      if (read?.failed) setRead(undefined);
      setVersion((v) => v + 1);
    },
  };
}

type Props = { session: Session; scroll?: React.RefObject<HTMLDivElement> };
export function TodayList(props: Props) {
  return <Day key={props.session.staff.id} {...props} />;
}
function Day({ session, scroll }: Props) {
  const router = useRouter();
  const { groups, now, items, loaded, failed, reload } = useToday(session);
  const [selected, setSelected] = useState<Reminder>();
  const focus = useCompletionFocus(items ?? []);
  const rememberVisit = useVisitReturn(session.staff.id, loaded, focus.fallback, scroll);
  const sections = [
    { id: "overdue", title: "Overdue", rows: groups.overdue, urgent: true },
    {
      id: "today",
      title: groups.today.some((row) => "scheduled_at" in row) ? "Visits and follow-ups" : "Follow up today",
      rows: groups.today,
      urgent: false,
    },
  ];
  function refreshSelection(receipt?: SavedFollowUp) {
    if (receipt) focus.afterSave(receipt);
    setSelected(undefined);
    reload(receipt);
  }
  return (
    <>
      <p className={s.date} ref={focus.fallback} tabIndex={-1}>{india(now).format("dddd, D MMMM")}</p>
      {failed ? (
        <>
          <p role="alert">Couldn’t refresh Today. Check your connection.</p>
          <Button onClick={() => reload()}>Try again</Button>
        </>
      ) : !loaded ? (
        <p role="status">Loading follow-ups…</p>
      ) : !groups.overdue.length && !groups.today.length ? (
        <EmptyState tab="today" onAction={() => void router.push("/crm/events")} />
      ) : null}
      {sections.map(
        ({ id, title, rows, urgent }) =>
          rows.length > 0 && (
            <section key={id} className={s.group} data-urgent={urgent}>
              <h2>{title}</h2>
              {rows.map((row) => {
                const appointment = "scheduled_at" in row;
                const name = appointment
                  ? row.event.contacts[0].person.full_name
                  : row.recipient.person.full_name;
                const instant = dueTime(row);
                const due = india(instant);
                const ago = india(now).startOf("day").diff(due.clone().startOf("day"), "days");
                const content = (
                  <>
                    <Avatar
                      initials={name
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((word) => Array.from(word)[0])
                        .join("")
                        .toUpperCase()}
                    />
                    <span className={s.summary}>
                      <strong>{name}</strong>
                      <time dateTime={instant}>
                        {ago > 0 && (
                          <>
                            {ago === 1 ? "Yesterday" : due.format("D MMM YYYY")}
                            <br />
                          </>
                        )}
                        {due.format("h:mm a")}
                      </time>
                      <small>{context(row.event.functions)}</small>
                      <span>{promise(row)}</span>
                    </span>
                  </>
                );
                return appointment ? (
                  <Link
                    key={"visit-" + row.id}
                    href={"/crm/event?id=" + row.event_id + "&from=today&appointment=" + row.id}
                    className={s.row}
                    data-event={row.event_id}
                    data-appointment={row.id}
                    onClick={rememberVisit}
                  >
                    {content}
                  </Link>
                ) : (
                  <button
                    key={row.id}
                    ref={focus.rowRef(row.id)}
                    type="button"
                    className={s.row}
                    onClick={({ currentTarget }) => {
                      focus.onOpen(currentTarget, row.id);
                      setSelected(row);
                    }}
                    aria-haspopup="dialog"
                  >
                    {content}
                  </button>
                );
              })}
            </section>
          ),
      )}
      {selected && (
        <Editor
          fromToday
          session={session}
          eventId={selected.event_id}
          workId={selected.id}
          revision={selected.event.revision}
          latestRevision={items?.find((row) => row.id === selected.id)?.event.revision}
          onDismiss={() => setSelected(undefined)}
          onSaved={refreshSelection}
          onStale={() => refreshSelection()}
        />
      )}
    </>
  );
}
