import React, { useEffect, useState } from "react";
import { ReviewSection, TextAction } from "../ui";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";
import { actionName, type Session, type Staff } from "./model";
import { Editor } from "./Editor";
import s from "./work.module.css";

export type StepsProps = { event: EventRecord; onChanged: () => void | Promise<void> };
export function EventSteps(props: StepsProps & { session: Session }) {
  return <Steps key={props.session.staff.id + props.event.id} {...props} />;
}
function Steps({ event, session, onChanged }: StepsProps & { session: Session }) {
  const [editing, setEditing] = useState<{ workId?: string; revision: number }>();
  const [team, setTeam] = useState<Staff[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const { client, recheck } = session;
  useEffect(() => {
    let current = true;
    listActiveStaff(client)
      .then((rows) => {
        if (current) {
          setTeam(rows);
          setFailed(false);
        }
      })
      .catch((error) => {
        if (!current) return;
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) recheck();
        setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [client, retry, recheck, event.revision]);
  const open = ["new_inquiry", "quote_sent"].includes(event.stage);
  return (
    <ReviewSection
      title="Next steps"
      action={
        open && (
          <TextAction onClick={() => setEditing({ revision: event.revision })}>Add follow-up</TextAction>
        )
      }
    >
      {!open ? (
        <p>No open follow-ups.</p>
      ) : (
        <>
          {failed && (
            <p role="alert">
              Couldn’t load assignees. <TextAction onClick={() => setRetry((r) => r + 1)}>Retry</TextAction>
            </p>
          )}
          {event.follow_ups
            .filter((f) => !f.completed_at)
            .map((work) => {
              const contact = event.contacts.find((c) => c.id === work.recipient_contact_id);
              const rep = team?.find((member) => member.id === work.assignee_staff_id);
              return (
                <button
                  key={work.id}
                  type="button"
                  className={s.row}
                  aria-haspopup="dialog"
                  onClick={() => setEditing({ workId: work.id, revision: event.revision })}
                >
                  <span className={s.summary}>
                    <strong>
                      {actionName(work.action)} · {contact?.person.full_name}
                    </strong>
                    <span className={s.edit}>Edit</span>
                    <small>
                      {india(work.due_at).format("D MMM YYYY · h:mm a")} ·{" "}
                      {rep?.display_name ?? (team ? "Check assignee" : "Loading assignee…")}
                    </small>
                    {work.note && <span>{work.note}</span>}
                  </span>
                </button>
              );
            })}
        </>
      )}
      {editing && (
        <Editor
          {...editing}
          session={session}
          eventId={event.id}
          onDismiss={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            void onChanged();
          }}
        />
      )}
    </ReviewSection>
  );
}
