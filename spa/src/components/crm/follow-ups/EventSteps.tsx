import React, { useLayoutEffect, useState } from "react";
import { ReviewSection, TextAction } from "../ui";
import { type EventRecord } from "../../../utils/lib/crm/reads";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { india } from "../../../utils/lib/crm/today";
import { eventStaff } from "../intake/Review";
import { actionName, type Session } from "./model";
import { recipientLabels } from "./Assignment";
import { Editor, type EditingState } from "./Editor";
import { useCompletionFocus } from "./useCompletionFocus";
import s from "./work.module.css";

export type StepsProps = {
  event: EventRecord;
  disabled?: boolean;
  onChanged: (saved: boolean) => void;
  onEditingChange?: (state: EditingState) => void;
};
export function EventSteps(props: StepsProps & { session: Session }) {
  return <Steps key={props.session.staff.id + props.event.id} {...props} />;
}
function Steps({ event, session, onChanged, onEditingChange, disabled }: StepsProps & { session: Session }) {
  const [editing, setEditing] = useState<{ workId?: string; revision: number }>();
  useLayoutEffect(() => {
    if (!editing) onEditingChange?.("closed");
  }, [editing, onEditingChange]);
  function refreshSteps(saved: boolean) {
    setEditing(undefined);
    onChanged(saved);
  }
  const outstanding = event.follow_ups.filter((f) => !f.completed_at);
  const focus = useCompletionFocus(outstanding, disabled);
  const recipient = recipientLabels(event);
  const label = eventStaff(event);
  const open = isOpenStage(event.stage);
  return (
    <ReviewSection
      title="Next steps"
      action={
        open &&
        !disabled && (
          <TextAction onClick={() => setEditing({ revision: event.revision })}>Add follow-up</TextAction>
        )
      }
    >
      {!open ? (
        <p ref={focus.fallback} tabIndex={-1}>No open follow-ups.</p>
      ) : (
        <>
          {outstanding.map((work) => {
            return (
              <button
                key={work.id}
                ref={focus.rowRef(work.id)}
                type="button"
                disabled={disabled}
                className={s.step}
                aria-haspopup="dialog"
                onClick={({ currentTarget }) => {
                  focus.onOpen(currentTarget, work.id);
                  setEditing({ workId: work.id, revision: event.revision });
                }}
              >
                <time dateTime={work.due_at}>
                  {india(work.due_at).format("D MMM YYYY")}
                  <small>{india(work.due_at).format("h:mm a")} IST</small>
                </time>
                <span>
                  <span className={s.task}>
                    {actionName(work.action)}
                    {!disabled && <span className={s.edit}>Edit</span>}
                  </span>
                  <small>{recipient(work.recipient_contact_id)} · {label(work.assignee_staff_id)}</small>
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
          onEditingChange={onEditingChange}
          eventId={event.id}
          latestRevision={event.revision}
          onDismiss={() => setEditing(undefined)}
          onSaved={(receipt) => {
            focus.afterSave(receipt);
            refreshSteps(true);
          }}
          onStale={() => refreshSteps(false)}
        />
      )}
    </ReviewSection>
  );
}
