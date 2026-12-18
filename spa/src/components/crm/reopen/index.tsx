import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReopenCommand } from "../../../utils/lib/crm/contracts";
import { functionDraft, orderFunctions, scheduleLabel } from "../../../utils/lib/crm/functions";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel } from "../../../utils/lib/crm/quotes";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { ReopenFields } from "../reopen/ReopenFields";
import { initialDraft, reminder, type Draft } from "./model";
import { SavedEventSummary } from "../intake/Review";
import { submitDecision, type Attempt, type DecisionChange } from "../outcomes/submit";
import { useCrmSession } from "../session";
import { BottomSheet, Button, CheckboxTile, TextAction } from "../ui";
import { useRead } from "../useRead";
import s from "../follow-ups/work.module.css";
import { Skelly } from "use-skelly/react";

type Props = {
  event: EventRecord;
  readLatest: (signal: AbortSignal) => Promise<EventRecord>;
  onDismiss: () => void;
  onChanged: (change: DecisionChange) => void;
  onPending: (pending: boolean) => void;
};

function sameLoss(before: EventRecord, after: EventRecord) {
  return after.id === before.id && after.stage === "lost" && !!before.loss && after.loss?.id === before.loss.id;
}

function schedule(event: EventRecord) {
  return orderFunctions(event.functions)
    .map((item) => item.name + " · " + scheduleLabel(functionDraft(item)))
    .join(" / ");
}

function reviewChanges(previous: EventRecord, current: EventRecord, selection: string, unresolvedId?: string) {
  // A blank select must stay blank. Keep tracking the corrected person so a
  // second refresh can distinguish a further correction from a removal.
  const recipientId = selection || unresolvedId;
  const before = previous.contacts.find((contact) => contact.id === recipientId);
  const after = current.contacts.find((contact) => contact.id === recipientId);
  // A correction can change the person or phone without changing the membership ID.
  let contactWarning: string | undefined;
  if (!after) contactWarning = "The selected contact was removed. Choose another contact.";
  else if (
    !selection ||
    before?.person_id !== after.person_id ||
    before?.person.full_name !== after.person.full_name ||
    before?.person.phone_e164 !== after.person.phone_e164
  ) {
    contactWarning = `The contact changed to ${after.person.full_name} · ${after.person.phone_e164}. Choose who to contact.`;
  }
  const latestSchedule = schedule(current);
  return {
    contactWarning,
    unresolvedId: contactWarning ? recipientId : undefined,
    updatedRole: after && !contactWarning && before?.relationship !== after.relationship
      ? after.person.full_name + " · " + (after.relationship || "Role cleared")
      : undefined,
    updatedSchedule: latestSchedule !== schedule(previous) ? latestSchedule : undefined,
    notesChanged: previous.notes !== current.notes,
    primaryChanged: previous.contacts[0].id !== current.contacts[0].id,
  };
}

function UpdatedDetails({ event, pending }: { event: EventRecord; pending: boolean }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <TextAction aria-expanded={expanded} disabled={pending} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Hide event details" : "Show updated event details"}
      </TextAction>
      {expanded && <SavedEventSummary event={event} />}
    </>
  );
}

type Review = { event: EventRecord; changes?: ReturnType<typeof reviewChanges> };

export function ReopenSheet({ event: latest, readLatest, onDismiss, onChanged, onPending }: Props) {
  const session = useCrmSession();
  const { client, staff } = session;
  // A background read must not retarget the draft or an outstanding request.
  const [{ event, changes }, setReview] = useState<Review>({ event: latest });
  const [accepted, setAccepted] = useState(false);
  const { loss } = event;
  const load = useCallback(async () => {
    const team = await listActiveStaff(client);
    // An empty list asks useRead to verify access before offering a retry.
    return team.some((member) => member.id === staff.id && member.auth_user_id === staff.auth_user_id) ? team : [];
  }, [client, staff.id, staff.auth_user_id]);
  const { result, reload } = useRead(load, event.revision);
  const team = result && "data" in result ? result.data : [];
  const changed = !sameLoss(event, latest) || latest.revision > event.revision;
  const [ownerId, setOwner] = useState(loss?.owner_staff_id);
  const [edits, setDraft] = useState<Draft>();
  const activeId = (id?: string) => team.find((member) => member.id === id)?.id ?? "";
  const owner = activeId(ownerId);
  // Only default the assignee before editing. A removed rep needs an explicit replacement.
  const draft = edits
    ? { ...edits, assignee_staff_id: activeId(edits.assignee_staff_id) }
    : {
        ...initialDraft(event, activeId(loss?.owner_staff_id) || activeId(staff.id), new Date()),
        date: "",
      };
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<"unavailable" | "denied" | "stale" | "invalid" | "uncertain">();
  const [retry, setRetry] = useState<ReopenCommand>();
  const [refresh, setRefresh] = useState<"reading" | "failed" | "unchanged" | "ended">();
  const reading = useRef<AbortController>();
  const instruction = useRef<HTMLDivElement>(null);
  const active = useRef<Attempt>();
  // An open record can be our own unconfirmed save. Only the identical receipt
  // retry can check it. A subsequent loss or conversion ends that option.
  const superseded =
    latest.id !== event.id ||
    latest.stage === "converted" ||
    (latest.stage === "lost" && !sameLoss(event, latest));
  const ended = refresh === "ended" || (superseded && !pending);
  const stale = problem === "stale" || (changed && !retry && !pending);
  const refreshFailed = refresh === "failed" || refresh === "unchanged";
  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = undefined;
      reading.current?.abort();
      reading.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    if (changed && (!retry || superseded) && !active.current?.posted) active.current?.controller.abort();
  }, [changed, retry, superseded]);

  useLayoutEffect(() => {
    // A conflict, refresh or staff retry can replace the focused control.
    if (ended || stale || (changes && result)) instruction.current?.focus();
  }, [changes, ended, refresh, result, stale]);

  const blocked = stale || problem === "denied";
  const frozen = blocked || !!retry;
  function close() {
    if (active.current) return;
    if (frozen) onChanged("refresh");
    else onDismiss();
  }

  async function refreshEvent() {
    if (reading.current || active.current) return;
    const controller = new AbortController();
    reading.current = controller;
    const timer = setTimeout(() => {
      // An underlying session lookup may not settle when the signal aborts.
      if (reading.current !== controller) return;
      reading.current = undefined;
      controller.abort();
      setRefresh("failed");
    }, 30000);
    setRefresh("reading");
    setAccepted(false);
    try {
      const current = await readLatest(controller.signal);
      controller.signal.throwIfAborted();
      if (!sameLoss(event, current)) {
        setRefresh("ended");
        return;
      }
      if (current.revision <= event.revision) {
        setRefresh("unchanged");
        return;
      }
      // The displayed assignee can be blank while staff are unavailable.
      // Carry the selection forward and validate it against the new roster.
      const retained = edits ?? draft;
      const updates = reviewChanges(event, current, retained.recipient_contact_id, changes?.unresolvedId);
      setDraft(updates.contactWarning ? { ...retained, recipient_contact_id: "" } : retained);
      setReview({ event: current, changes: updates });
      setProblem(undefined);
      setRefresh(undefined);
    } catch {
      if (reading.current === controller) setRefresh("failed");
    } finally {
      clearTimeout(timer);
      if (reading.current === controller) reading.current = undefined;
    }
  }

  const canAssign = !!(
    owner && draft.assignee_staff_id && event.contacts.some((contact) => contact.id === draft.recipient_contact_id)
  );
  const ready = !!retry || !!(canAssign && draft.date && draft.time && (!changes || accepted));
  async function save() {
    if (active.current || reading.current || !ready || blocked || !loss) return;
    const command = retry ?? {
      event_id: event.id,
      revision: event.revision,
      loss_id: loss.id,
      owner_staff_id: owner,
      request_id: crypto.randomUUID(),
      item: reminder(draft),
    };
    const attempt = { controller: new AbortController(), posted: false };
    active.current = attempt;
    setPending(true);
    onPending(true);
    setProblem(undefined);
    const outcome = await submitDecision(session, { endpoint: "/api/crm/reopen", command }, attempt);
    if (active.current !== attempt) return;
    active.current = undefined;
    setPending(false);
    onPending(false);
    if (outcome === "saved" || outcome === "replayed") return onChanged(outcome);
    setProblem(outcome);
    if (outcome === "uncertain") setRetry(command);
    if (outcome === "stale") setRetry(undefined);
    if (outcome === "invalid") {
      setRetry(undefined);
      setAccepted(false);
      reload();
    }
    if (outcome === "denied") void session.recheck();
  }

  if (ended) {
    return (
      <BottomSheet title="Reopen inquiry?" open onDismiss={onDismiss}>
        <div data-outcome data-sheet-instruction="" ref={instruction} tabIndex={-1} role="alert">
          {latest.stage === "lost" ? "The loss decision changed." : "This inquiry is no longer lost."}{" "}
          {retry ? "Check Progress updates for the earlier request." : "Your draft hasn’t been applied."}
        </div>
        <Button onClick={onDismiss}>View event</Button>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet title="Reopen inquiry?" open pending={pending} onDismiss={close}>
      <p data-outcome>
        {event.contacts[0].person.full_name}
        {loss &&
          loss.amount_paise !== null &&
          " · " + formatRupees(loss.amount_paise) + (loss.gst ? " · " + gstLabel(loss.gst) : "")}
      </p>
      {loss && (
        <p>
          Return to {loss.previous_stage === "quote_sent" ? "Quote sent" : "New inquiry"} and keep the original
          decision in Progress updates.
        </p>
      )}
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {changes && !frozen && (
          <div className={s.callout} data-sheet-instruction="" ref={instruction} tabIndex={-1} role="status">
            <p>The loss decision is unchanged. Review your draft before reopening.</p>
            {changes.updatedSchedule && <p>Updated schedule · {changes.updatedSchedule}</p>}
            {changes.notesChanged && <p>Updated event notes · {event.notes || "Cleared"}</p>}
            {changes.primaryChanged && <p>New primary contact · {event.contacts[0].person.full_name}</p>}
            {changes.updatedRole && <p>Updated role · {changes.updatedRole}</p>}
          </div>
        )}
        {!!team.length && changes && !frozen && !canAssign && (
          <p role="alert">
            {!owner && "Choose an active event owner. "}
            {!draft.recipient_contact_id && changes.contactWarning}
            {!draft.assignee_staff_id && " Choose an active assignee."}
          </p>
        )}
        {changes && !frozen && <UpdatedDetails event={event} pending={pending} />}
        {team.length ? (
          <ReopenFields
            event={event}
            owner={owner}
            onOwner={(value) => {
              setAccepted(false);
              setOwner(value);
            }}
            team={team}
            staffId={staff.id}
            draft={draft}
            onDraft={(value) => {
              setAccepted(false);
              setDraft(value);
            }}
            disabled={pending || frozen}
          />
        ) : blocked ? null : !result ? (
          <Skelly preset="generic" rows={1} />
        ) : (
          <>
            <p role="alert">Couldn’t load active staff.{changes && " Your draft is still here."}</p>
            <Button onClick={reload}>Try again</Button>
          </>
        )}
        {changes && !!team.length && !frozen && (
          <CheckboxTile
            label="I’ve reviewed the updated event and follow-up"
            checked={accepted}
            disabled={pending || !canAssign}
            onChange={(e) => setAccepted(e.target.checked)}
          />
        )}
        <div className={s.footer} data-sheet-actions="">
          {problem === "invalid" && !!team.length && !stale && (
            <p role="alert">Check the active owner, contact, rep and reminder time.</p>
          )}
          {problem === "unavailable" && !stale && <p role="alert">Couldn’t check your sign-in. Try again.</p>}
          {stale && refresh === "reading" ? (
            <p role="status">Refreshing event…</p>
          ) : stale && (
            <div role="alert" data-sheet-instruction="" ref={instruction} tabIndex={-1}>
              {refresh === "unchanged"
                ? "No newer event was found. This loss couldn’t be reopened. Your draft is still here."
                : refresh === "failed"
                  ? "Couldn’t refresh the event. Your draft is still here."
                  : "This event changed. Check the latest decision."}
            </div>
          )}
          {problem === "denied" && <p role="alert">Check your staff access and refresh the event.</p>}
          {problem === "uncertain" && (
            <p role="alert">
              Couldn’t confirm whether the inquiry reopened. Retry the same request or refresh the event.
            </p>
          )}
          <div className={s.actions}>
            <Button tone="secondary" onClick={close} disabled={pending}>
              {problem === "denied" || retry ? "Refresh event" : "Cancel"}
            </Button>
            {stale && problem !== "denied" && (
              <Button onClick={refreshEvent} pending={refresh === "reading"}>
                {refreshFailed ? "Try again" : "Refresh event"}
              </Button>
            )}
            {!blocked && (!!team.length || retry) && (
              <Button
                type="submit"
                pending={pending}
                disabled={!ready}
                onClick={(e) => {
                  // A fast failure can turn the second tap into a retry.
                  if (e.detail > 1) e.preventDefault();
                }}
              >
                {retry ? "Retry reopening" : "Reopen inquiry"}
              </Button>
            )}
          </div>
        </div>
      </form>
    </BottomSheet>
  );
}
