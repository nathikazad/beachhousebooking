import { createPortal } from "react-dom";
import React, { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { FunctionChange } from "../../../utils/lib/crm/contracts";
import { functionInput, functionDraft } from "../../../utils/lib/crm/functions";
import { Toast, TextAction } from "../ui";
import { FunctionEditor, type Origin } from "./FunctionEditor";
import { FunctionList, type FunctionItem } from "./FunctionList";
import type { AvailabilityView } from "./FunctionAvailability";
import { useFinalRemoval, type RemovalContext } from "./useFinalRemoval";
import s from "./functions.module.css";

type DraftProps = {
  origin: Exclude<Origin, "saved">;
  editorHost?: React.RefObject<HTMLDivElement>;
  progress?: React.ReactNode;
  value: FunctionItem[];
  onChange: (next: FunctionItem[]) => void;
};
type SavedProps = {
  event: EventRecord;
  client: SupabaseClient;
  authUserId: string;
  recheck: () => void;
  disabled?: boolean;
  linked?: readonly string[];
  availability?: AvailabilityView;
  removal?: RemovalContext;
  onChanged: (signal?: AbortSignal) => void | Promise<void>;
};

type Change = {
  action: "add" | "edit" | "delete" | "restore";
  item: FunctionItem;
  index: number;
  revision: number;
};

export function DraftFunctions({ value, onChange, origin, editorHost, progress }: DraftProps) {
  function apply({ action, item, index }: Change) {
    const next = [...value];
    switch (action) {
      case "add":
        next.push(item);
        break;
      case "edit":
        next[index] = item;
        break;
      case "delete":
        next.splice(index, 1);
        break;
      case "restore":
        next.splice(index, 0, item);
        break;
    }
    onChange(next);
    return 0;
  }
  return (
    <Functions
      value={value}
      origin={origin}
      progress={progress}
      editorHost={editorHost}
      apply={apply}
      revision={0}
    />
  );
}

async function submit(
  { client, authUserId, recheck }: SavedProps,
  command: FunctionChange,
  signal: AbortSignal,
) {
  const { data } = await client.auth.getSession();
  signal.throwIfAborted();
  if (!data.session || data.session.user.id !== authUserId) {
    recheck();
    throw new Error("denied");
  }
  const res = await fetch("/api/crm/functions", {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + data.session.access_token,
    },
    body: JSON.stringify(command),
  });
  signal.throwIfAborted();
  if (res.status === 401 || res.status === 403) {
    recheck();
    throw new Error("denied");
  }
  if (res.status === 400) throw new Error("invalid");
  if (res.status === 409) throw new Error("stale");
  if (res.status === 413) throw new Error("too_large");
  if (!res.ok) throw new Error("failed");
  const result = await res.json();
  if (result.revision !== command.revision + 1) throw new Error("failed");
  return result.revision as number;
}

export function SavedFunctions(props: SavedProps) {
  const { event, onChanged } = props;
  function apply({ action, item, revision }: Change, signal: AbortSignal) {
    const target = { eventId: event.id, revision };
    const functionId = item.key;
    if (action === "delete" || action === "restore")
      return submit(props, { ...target, action, functionId }, signal);
    const value = functionInput(item);
    return submit(
      props,
      action === "add" ? { ...target, action, value } : { ...target, action, value, functionId },
      signal,
    );
  }
  return (
    <Functions
      key={[props.authUserId, props.removal?.session.staff.id, event.id].join(":")}
      value={event.functions.map(functionDraft)}
      origin="saved"
      revision={event.revision}
      apply={apply}
      disabled={props.disabled}
      linked={props.linked}
      availability={props.availability && { ...props.availability, locked: props.linked }}
      converted={event.stage === "converted"}
      removal={props.removal}
      refresh={onChanged}
    />
  );
}

function comparableInput(item: FunctionItem) {
  // Compare absent and empty stays alike, but still send [] to clear saved rows.
  return JSON.stringify(functionInput({ ...item, stays: item.stays ?? [] }));
}

function deletionMessage(name: string) {
  const letters = Array.from(name);
  return (letters.length > 22 ? letters.slice(0, 21).join("") + "…" : name) + " deleted";
}

type Editing = { host: HTMLElement; original?: FunctionItem; value: FunctionItem; revision: number };
type Removal = { item: FunctionItem; index: number; revision: number; until: number };

// A link can arrive while the editor is open. Display and submit the same
// schedule from the opened revision, keeping unrelated draft changes.
function withSavedSchedule(draft: FunctionItem, original: FunctionItem): FunctionItem {
  return {
    ...draft,
    name: original.name,
    event_date: original.event_date,
    start_time: original.start_time,
    end_time: original.end_time,
    choices: { ...draft.choices, venues: original.choices.venues },
  };
}

// Session lookup and the parent read may not support cancellation. Stop waiting
// for them too, and never start a POST after its deadline or a session switch.
async function bounded<T>(controller: AbortController, work: () => T | Promise<T>): Promise<T> {
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
    return await Promise.race([work(), aborted]);
  } finally {
    clearTimeout(timer);
  }
}

const recoveryMessages = {
  stale: "This event changed. Check the latest details before saving again.",
  undo: "This event changed. Couldn’t undo the removal. Reload to check the latest details.",
  uncertain: "Couldn’t confirm the change. Reload to check the event before trying again.",
  saved: "Saved. Reload the event to see the latest details.",
};

function Functions({
  value,
  origin,
  revision,
  apply,
  refresh,
  disabled,
  linked,
  availability,
  removal,
  converted,
  progress,
  editorHost,
}: {
  value: FunctionItem[];
  origin: Origin;
  revision: number;
  editorHost?: DraftProps["editorHost"];
  progress?: React.ReactNode;
  apply: (change: Change, signal: AbortSignal) => number | Promise<number>;
  refresh?: SavedProps["onChanged"];
  disabled?: boolean;
  linked?: readonly string[];
  availability?: AvailabilityView;
  removal?: RemovalContext;
  converted?: boolean;
}) {
  const [editing, setEditing] = useState<Editing>();
  const [undo, setUndo] = useState<Removal>();
  const [error, setError] = useState<string>();
  const [saving, setPending] = useState(false);
  const finalRemoval = useFinalRemoval(removal, revision, () => setEditing(undefined));
  const pending = saving || finalRemoval.busy;
  const unresolved = finalRemoval.step === "unknown";
  const [recovery, setRecovery] = useState<keyof typeof recoveryMessages>();
  const needsRecovery = unresolved || !!recovery;
  const listAvailability =
    availability && (pending || needsRecovery) ? { data: needsRecovery ? null : undefined } : availability;
  const busy = useRef<AbortController>();
  const list = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  useEffect(() => () => busy.current?.abort(), []);
  const warnOnLeave = origin === "saved" && (!!editing || pending);
  useEffect(() => {
    if (!warnOnLeave) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [warnOnLeave]);
  function clearUndo() {
    // Park focus while the list controls are disabled during a restore.
    if (document.activeElement === undoButton.current) list.current?.focus({ preventScroll: true });
    setUndo(undefined);
  }

  useEffect(() => {
    if (!undo) return;
    undoButton.current?.focus({ preventScroll: true });
    const timer = setTimeout(clearUndo, Math.max(0, undo.until - Date.now()));
    return () => clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    if (!pending && !undo && document.activeElement === list.current) {
      list.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    }
  }, [pending, undo]);

  function open(item?: FunctionItem) {
    finalRemoval.clear();
    setError(undefined);
    setRecovery(undefined);
    const host = editorHost?.current ?? list.current!;
    setEditing({ host, original: item, value: item ? { ...item } : functionDraft(), revision });
  }

  async function reload() {
    if (!refresh || busy.current) return;
    const controller = new AbortController();
    busy.current = controller;
    setPending(true);
    try {
      await bounded(controller, () => refresh(controller.signal));
      setRecovery(undefined);
      setEditing(undefined);
      setError(undefined);
    } catch {
      setError("Couldn’t reload the event. Check your connection and try again.");
    } finally {
      busy.current = undefined;
      setPending(false);
    }
  }

  async function commit(change: Change) {
    if (busy.current || (recovery && change.action !== "restore")) return;
    const controller = new AbortController();
    busy.current = controller;
    setPending(true);
    setError(undefined);
    const { item, action, index } = change;
    if (action === "restore") clearUndo();
    try {
      if (index < 0) throw new Error("stale");
      const next = await bounded(controller, () => apply(change, controller.signal));
      if (!list.current) return;
      setUndo(undefined);
      setRecovery(undefined);
      if (refresh) {
        try {
          await bounded(controller, () => refresh(controller.signal));
        } catch {
          setRecovery("saved");
        }
      }
      setEditing(undefined);
      if (action === "delete") {
        setUndo({ item, index, revision: next, until: Date.now() + 5000 });
      }
    } catch (cause) {
      setUndo(undefined);
      if (cause instanceof Error && cause.message === "denied") {
        setError("You no longer have access. Check your staff sign-in.");
      } else if (cause instanceof Error && cause.message === "invalid") {
        setError("Change rejected. Check the function details and any Booking links before trying again.");
      } else if (cause instanceof Error && cause.message === "too_large") {
        setError("This function is too large. Shorten service notes or remove extra stays and try again.");
      } else if (cause instanceof Error && cause.message === "stale") {
        setRecovery(action === "restore" ? "undo" : "stale");
      } else {
        setRecovery("uncertain");
      }
    } finally {
      busy.current = undefined;
      setPending(false);
    }
  }

  const scheduleLocked = !!editing?.original && !!linked?.includes(editing.original.key);
  const working =
    editing?.original && scheduleLocked ? withSavedSchedule(editing.value, editing.original) : editing?.value;
  const blocked = disabled
    ? "Saving is unavailable until the event and Booking details are up to date."
    : converted && !editing?.original
      ? "Reopen this event before adding a function."
      : undefined;
  const review =
    editing?.original && removal?.plan?.function_id === editing.original.key ? removal.plan : undefined;
  const canDelete = !scheduleLocked && (origin !== "saved" || value.length > 1);

  function finish(remove: boolean) {
    if (
      !editing ||
      !working ||
      blocked ||
      needsRecovery ||
      pending ||
      busy.current ||
      (remove && !canDelete)
    )
      return;
    const { original, revision } = editing;
    if (remove && review) {
      setError(undefined);
      setUndo(undefined);
      finalRemoval.start(review.function_id);
      return;
    }
    const item =
      remove && original
        ? original
        : {
            ...working,
            name: working.name.trim(),
            notes: working.notes.trim(),
            choices: { ...working.choices, service_notes: working.choices.service_notes?.trim() || null },
            guest_count: working.guest_count.trim(),
          };
    if (origin === "saved" && original && !remove) {
      if (comparableInput(original) === comparableInput(item)) {
        setEditing(undefined);
        return;
      }
    }
    void commit({
      item,
      revision,
      action: remove ? "delete" : original ? "edit" : "add",
      index: original ? value.findIndex((row) => row.key === original.key) : value.length,
    });
  }
  const latest =
    recovery === "stale" && editing?.original && revision > editing.revision
      ? value.find((item) => item.key === editing.original?.key)
      : undefined;
  const message = [
    recovery && recoveryMessages[recovery],
    editing && recovery && "Loading the latest details will discard your edits.",
    editing && finalRemoval.message,
    error,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div ref={list} tabIndex={-1}>
      <FunctionList
        value={value}
        onEdit={open}
        onAdd={converted ? undefined : () => open()}
        pending={disabled || pending || needsRecovery}
        availability={listAvailability}
      />
      {!editing && finalRemoval.message && (
        <div role="status">
          {finalRemoval.message}
          {unresolved && <TextAction onClick={finalRemoval.recover}>Check result</TextAction>}
        </div>
      )}
      {!editing && message && (
        <div role="alert" className={s.error}>
          {message}
          {recovery && (
            <TextAction disabled={pending} onClick={reload}>
              Reload event
            </TextAction>
          )}
        </div>
      )}
      {editing &&
        working &&
        createPortal(
          <FunctionEditor
            key={editing.revision}
            progress={progress}
            origin={origin}
            original={editing.original}
            value={working}
            onChange={(item) => setEditing({ ...editing, value: item })}
            onSave={() => finish(false)}
            onBack={() => {
              setEditing(undefined);
              setError(undefined);
              if (latest) setRecovery(undefined);
            }}
            onDelete={canDelete ? () => finish(true) : undefined}
            removal={
              review && {
                proof: removal?.enabled && revision === editing.revision ? review.proof : null,
                step: finalRemoval.step,
                cancel: finalRemoval.cancel,
                clear: finalRemoval.clear,
              }
            }
            scheduleLocked={scheduleLocked}
            blocked={blocked}
            pending={pending}
            error={message}
            recovery={
              unresolved
                ? { label: "Check result", onClick: finalRemoval.recover }
                : latest
                  ? { label: "Reopen latest", onClick: () => open(latest) }
                  : recovery
                    ? { label: "Reload event", onClick: reload }
                    : undefined
            }
          />,
          editing.host,
        )}
      <Toast
        message={undo ? deletionMessage(undo.item.name) : null}
        action={
          undo
            ? {
                label: "Undo",
                ref: undoButton,
                onClick: () => {
                  if (Date.now() < undo.until) void commit({ ...undo, action: "restore" });
                },
              }
            : undefined
        }
      />
    </div>
  );
}
