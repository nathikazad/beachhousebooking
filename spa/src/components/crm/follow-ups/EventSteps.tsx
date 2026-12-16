import React, { useState } from "react";
import { ReviewSection, TextAction } from "../ui";
import { type EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";
import { repLabels } from "../../../utils/lib/crm/labels";
import { actionName, type Session } from "./model";
import { Editor } from "./Editor";
import s from "./work.module.css";

export type StepsProps = { event: EventRecord; onChanged: () => void | Promise<void> };
export function EventSteps(props: StepsProps & { session: Session }) {
  return <Steps key={props.session.staff.id + props.event.id} {...props} />;
}
function Steps({ event, session, onChanged }: StepsProps & { session: Session }) {
  const [editing, setEditing] = useState<{ workId?: string; revision: number }>();
  const [refresh, setRefresh] = useState<"ready" | "loading" | "failed">("ready");
  async function refreshSaved() {
    setEditing(undefined);
    setRefresh("loading");
    try {
      await onChanged();
      setRefresh("ready");
    } catch {
      setRefresh("failed");
    }
  }
  const outstanding = event.follow_ups.filter((f) => !f.completed_at);
  const label = repLabels([
    { id: event.owner_staff_id, ...event.owner },
    ...outstanding.map((f) => ({ id: f.assignee_staff_id, ...f.assignee })),
  ]);
  if (refresh !== "ready")
    return (
      <ReviewSection title="Next steps">
        {refresh === "loading" ? (
          <p role="status">Saved. Refreshing next steps…</p>
        ) : (
          <>
            <p role="alert">Saved, but couldn’t refresh the event.</p>
            <TextAction onClick={refreshSaved}>Retry refresh</TextAction>
          </>
        )}
      </ReviewSection>
    );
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
          {outstanding.map((work) => {
            const contact = event.contacts.find((c) => c.id === work.recipient_contact_id);

            return (
              <button
                key={work.id}
                type="button"
                className={s.row}
                aria-haspopup="dialog"
                onClick={() => setEditing({ workId: work.id, revision: event.revision })}
              >
                <span className={s.summary}>
                  <strong>{actionName(work.action)}</strong>
                  <span className={s.edit}>Edit</span>
                  <small>
                    {contact?.person.full_name} · {label(work.assignee_staff_id)}
                    <br />
                    {india(work.due_at).format("D MMM YYYY · h:mm a")} IST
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
          onSaved={refreshSaved}
        />
      )}
    </ReviewSection>
  );
}
