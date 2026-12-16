import React, { useEffect, useState } from "react";
import { Avatar, Button } from "../ui";
import { dayEnd, groupToday, india, listToday, type Reminder } from "../../../utils/lib/crm/today";
import type { FollowUpChange } from "../../../utils/lib/crm/contracts";
import { Editor } from "./Editor";
import { actionName, context, type Session } from "./model";
import s from "./work.module.css";

function promise(row: Reminder) {
  const action = actionName(row.action);
  if (!row.note) return action;
  const note = row.note.toLowerCase();
  return note === action.toLowerCase() || note.startsWith(action.toLowerCase() + " ")
    ? row.note
    : action + " · " + row.note;
}

function useToday({ client, staff, recheck, listVersion }: Session) {
  const [items, setItems] = useState<Reminder[]>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const groups = groupToday(items ?? [], now);
  const end = dayEnd(now);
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
      try {
        const rows = await listToday(client, staff.id, at);
        if (id !== latest) return;
        setItems(rows);
        setFailed(false);
      } catch (error) {
        if (id !== latest) return;
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          ["42501", "PGRST301", "PGRST303"].includes(String(error.code))
        ) {
          setItems(undefined);
          recheck();
        }
        setFailed(true);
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
    groups,
    failed,
    loaded: !!items,
    reload: (command?: FollowUpChange) => {
      // A confirmed move or completion must disappear even if the next
      // read fails. Preserve siblings and verify an empty day on the server.
      if (
        command &&
        command.operation !== "add" &&
        (command.operation === "complete" ||
          command.item.assignee_staff_id !== staff.id ||
          Date.parse(command.item.due_at) >= dayEnd(new Date()))
      ) {
        setItems((rows) => {
          const remaining = rows?.filter((row) => row.id !== command.work_id);
          return remaining?.length ? remaining : undefined;
        });
      }
      setFailed(false);
      setVersion((v) => v + 1);
    },
  };
}

export function TodayList({ session }: { session: Session }) {
  return <Day key={session.staff.id} session={session} />;
}
function Day({ session }: { session: Session }) {
  const { groups, now, loaded, failed, reload } = useToday(session);
  const [selected, setSelected] = useState<Reminder>();
  const sections = [
    { title: "Overdue", rows: groups.overdue, urgent: true },
    { title: "Follow up today", rows: groups.today, urgent: false },
  ];
  function refreshSelection(command?: FollowUpChange) {
    setSelected(undefined);
    reload(command);
  }
  return (
    <>
      <p className={s.date}>{india(now).format("dddd, D MMMM")}</p>
      {failed ? (
        <>
          <p role="alert">Couldn’t refresh Today. Check your connection.</p>
          <Button onClick={() => reload()}>Try again</Button>
        </>
      ) : !loaded ? (
        <p role="status">Loading follow-ups…</p>
      ) : !groups.overdue.length && !groups.today.length ? (
        <div className={s.empty} role="status">
          <strong>You’re all caught up</strong>
          <p>No overdue work or follow-ups due today.</p>
        </div>
      ) : null}
      {sections.map(
        ({ title, rows, urgent }) =>
          rows.length > 0 && (
            <section key={title} className={s.group} data-urgent={urgent}>
              <h2>{title}</h2>
              {rows.map((row) => {
                const name = row.recipient.person.full_name;
                const due = india(row.due_at);
                const ago = india(now).startOf("day").diff(due.clone().startOf("day"), "days");
                return (
                  <button
                    key={row.id}
                    type="button"
                    className={s.row}
                    onClick={() => setSelected(row)}
                    aria-haspopup="dialog"
                  >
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
                      <time dateTime={row.due_at}>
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
          onDismiss={() => setSelected(undefined)}
          onSaved={refreshSelection}
          onStale={() => refreshSelection()}
        />
      )}
    </>
  );
}
