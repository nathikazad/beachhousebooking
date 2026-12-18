import { useRouter } from "next/router";
import { EmptyState } from "../ui/EmptyState";
import Link from "next/link";
import { listOwnerAppointments, type TodayAppointment } from "../../../utils/lib/crm/appointments";
import React, { useEffect, useState } from "react";
import { Avatar, Button } from "../ui";
import { dayEnd, groupToday, india, listToday, type Reminder } from "../../../utils/lib/crm/today";
import { type SavedFollowUp } from "./Editor";
import { useReminders } from "./Reminders";
import { useVisitReturn } from "./useVisitReturn";
import { Skelly } from "use-skelly/react";
import { functionDateLabel } from "../../../utils/lib/crm/functionDate";
import { orderFunctions } from "../../../utils/lib/crm/functions";
import type { Session } from "./model";
import s from "./work.module.css";

export const context = (functions: TodayAppointment["event"]["functions"]) =>
  orderFunctions(functions)
    .map((f) => f.name + " · " + functionDateLabel(f))
    .join(" / ");

type Work = Reminder | TodayAppointment;
function dueTime(row: Work) {
  return "scheduled_at" in row ? row.scheduled_at : row.due_at;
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
    ...(items ?? []).filter((item) => !item.completed_at),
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
      if (receipt && command && command.operation !== "add") {
        // Keep confirmed work visible if the read fails. Siblings on the same
        // reviewed revision can be completed without waiting for a round trip.
        const at = new Date();
        setItems((rows) => {
          const remaining = rows?.flatMap((row) => {
            if (row.event_id !== command.event_id || row.event.revision > receipt.revision) return [row];
            const event = { ...row.event, revision: receipt.revision };
            if (row.id !== command.work_id) {
              return row.event.revision === command.revision ? [{ ...row, event }] : [row];
            }
            if (command.operation === "delete") return [];
            if (command.operation === "complete") {
              // A receipt confirms the change, not the day of a lost response.
              // Across India midnight only the stored timestamp can place it.
              if (!row.completed_at && receipt.attemptedAt && dayEnd(receipt.attemptedAt) !== dayEnd(at))
                return [];
              return [{ ...row, event, completed_at: row.completed_at ?? at.toISOString() }];
            }
            if (command.operation === "reopen") {
              // Reopened work returns to Today only while it is due today or earlier.
              if (Date.parse(row.due_at) >= dayEnd(at)) return [];
              return [{ ...row, event, completed_at: null }];
            }
            if (command.operation === "edit") {
              if (Date.parse(command.item.due_at) >= dayEnd(at)) return [];
              return [{ ...row, event, ...command.item }];
            }
            return [row];
          });
          // Confirm an empty list with the server before showing all caught up.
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
  const active = items?.filter((item) => !item.completed_at) ?? [];
  const completed =
    items?.filter((item) => item.completed_at && dayEnd(new Date(item.completed_at)) === dayEnd(now)) ?? [];
  const reminders = useReminders(session, active, reload, { fromToday: true });
  const rememberVisit = useVisitReturn(session.staff.id, loaded, reminders.fallback, scroll);
  const sections = [
    { id: "overdue", title: "Overdue", rows: groups.overdue, urgent: true },
    {
      id: "today",
      title: "Today",
      rows: groups.today,
      urgent: false,
    },
  ];
  return (
    <>
      <p className={s.date} ref={reminders.fallback} tabIndex={-1}>
        {india(now).format("dddd, D MMMM")}
      </p>
      {failed ? (
        <>
          <p role="alert">Couldn’t refresh Today. Check your connection.</p>
          <Button onClick={() => reload()}>Try again</Button>
        </>
      ) : loaded && !groups.overdue.length && !groups.today.length && !completed.length ? (
        <EmptyState tab="today" onAction={() => void router.push("/crm/events")} />
      ) : null}
      {/* A retry or a new India day draws the skeleton over rows kept mounted, so focus
          and controls survive. Before the first read there are no rows, so pass no
          children and the learned layout reserves its own height. */}
      <Skelly name="crm-today" loading={!loaded && !failed} style={{ display: "flex", flexDirection: "column", gap: "var(--crm-gap)" }}>
      {items || failed ? (
      <>
      {sections.map(
        ({ id, title, rows, urgent }) =>
          rows.length > 0 && (
            <section key={id} className={s.group} data-urgent={urgent}>
              <h2>
                {title} {!urgent && <small>{rows.length}</small>}
              </h2>
              {rows.map((row) => {
                if (!("scheduled_at" in row)) {
                  const due = india(row.due_at);
                  const ago = india(now).startOf("day").diff(due.clone().startOf("day"), "days");
                  const date = ago === 1 ? "Yesterday, " : ago > 1 ? due.format("D MMM YYYY, ") : "";
                  return reminders.row(
                    row,
                    row.event_id,
                    row.event.revision,
                    nameOf(row) + " · " + date + due.format("h:mm a"),
                    urgent,
                  );
                }
                const name = row.event.contacts[0].person.full_name;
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
                      <span>Scheduled visit{row.note && " · " + row.note}</span>
                    </span>
                  </>
                );
                return (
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
                );
              })}
            </section>
          ),
      )}
      {(loaded || completed.length > 0) && (
        <section className={s.group}>
          <h2 className={s.completed}>Completed today · {completed.length}</h2>
          {completed.map((row) =>
            reminders.completed(
              row,
              row.event_id,
              row.event.revision,
              nameOf(row) + " · " + india(row.due_at).format("h:mm a"),
            ),
          )}
        </section>
      )}
      </>
      ) : undefined}
      </Skelly>
      {reminders.controls}
    </>
  );
}

function nameOf(row: Reminder) {
  return (
    row.recipient?.person.full_name ??
    (row.recipient_contact_id ? "Former contact" : row.event.contacts[0].person.full_name)
  );
}
