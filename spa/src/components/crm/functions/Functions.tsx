import { createPortal } from "react-dom";
import React, { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { FunctionChange } from "../../../utils/lib/crm/contracts";
import { functionInput, functionDraft } from "../../../utils/lib/crm/functions";
import { Toast, TextAction } from "../ui";
import { FunctionEditor, type Origin } from "./FunctionEditor";
import { FunctionList, type FunctionItem } from "./FunctionList";
import s from "./functions.module.css";

type DraftProps = {
  origin: Exclude<Origin, "saved">;
  value: FunctionItem[];
  onChange: (next: FunctionItem[]) => void;
};
type SavedProps = {
  event: EventRecord;
  client: SupabaseClient;
  authUserId: string;
  recheck: () => void;
  onChanged: () => void | Promise<void>;
};

type Change = {
  action: "add" | "edit" | "delete" | "restore";
  item: FunctionItem;
  index: number;
  revision: number;
};

export function DraftFunctions({ value, onChange, origin }: DraftProps) {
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
  return <Functions value={value} origin={origin} apply={apply} revision={0} />;
}

async function submit({ client, authUserId, recheck }: SavedProps, command: FunctionChange) {
  const { data } = await client.auth.getSession();
  if (!data.session || data.session.user.id !== authUserId) {
    recheck();
    throw new Error("denied");
  }
  const res = await fetch("/api/crm/functions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + data.session.access_token,
    },
    body: JSON.stringify(command),
  });
  if (res.status === 401 || res.status === 403) {
    recheck();
    throw new Error("denied");
  }
  if (res.status === 409) throw new Error("stale");
  if (!res.ok) throw new Error("failed");
  const result = await res.json();
  if (result.revision !== command.revision + 1) throw new Error("failed");
  return result.revision as number;
}

export function SavedFunctions(props: SavedProps) {
  const { event, onChanged } = props;
  function apply({ action, item, revision }: Change) {
    const target = { eventId: event.id, revision };
    const functionId = item.key;
    if (action === "delete" || action === "restore") return submit(props, { ...target, action, functionId });
    const value = functionInput(item);
    return submit(
      props,
      action === "add" ? { ...target, action, value } : { ...target, action, value, functionId },
    );
  }
  return (
    <Functions
      key={event.id}
      value={event.functions.map(functionDraft)}
      origin="saved"
      revision={event.revision}
      apply={apply}
      refresh={onChanged}
    />
  );
}

function deletionMessage(name: string) {
  const letters = Array.from(name);
  return (letters.length > 22 ? letters.slice(0, 21).join("") + "…" : name) + " deleted";
}

type Editing = { host: HTMLElement; original?: FunctionItem; value: FunctionItem; revision: number };
type Removal = { item: FunctionItem; index: number; revision: number; until: number };

function Functions({
  value,
  origin,
  revision,
  apply,
  refresh,
}: {
  value: FunctionItem[];
  origin: Origin;
  revision: number;
  apply: (change: Change) => number | Promise<number>;
  refresh?: SavedProps["onChanged"];
}) {
  const [editing, setEditing] = useState<Editing>();
  const [undo, setUndo] = useState<Removal>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const busy = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(undefined), Math.max(0, undo.until - Date.now()));
    return () => clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    if (undo && !editing) list.current?.focus({ preventScroll: true });
  }, [undo, editing]);

  function open(item?: FunctionItem) {
    setError(undefined);
    // Intake owns the outer form. Keep the editor form beside it in the CRM root.
    const host = list.current!.closest("form")?.parentElement ?? list.current!;
    setEditing({ host, original: item, value: item ? { ...item } : functionDraft(), revision });
  }
  async function reload() {
    try {
      await refresh?.();
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
    }
  }
  async function commit(change: Change) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(undefined);
    try {
      const { item, action, index } = change;
      if (index < 0) throw new Error("stale");
      const next = await apply(change);
      if (!list.current) return;
      setUndo(undefined);
      await reload();
      setEditing(undefined);
      if (action === "delete") {
        setUndo({ item, index, revision: next, until: Date.now() + 5000 });
      }
    } catch (cause) {
      if (cause instanceof Error && cause.message === "denied") {
        setError("You no longer have access. Check your staff sign-in.");
      } else if (cause instanceof Error && cause.message === "stale") {
        setError(
          change.action === "restore"
            ? "This event changed. Couldn’t undo the removal. Check the latest details."
            : "This event changed. Go back and reopen the function to check the latest details.",
        );
        setUndo(undefined);
        try {
          await refresh?.();
        } catch {
          setError("This event changed. Reload the event to check the latest details.");
        }
      } else {
        setError("Couldn’t confirm the change. Check your connection and reload the event.");
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function finish(remove: boolean) {
    if (!editing) return;
    const { original, value: working, revision } = editing;
    const item =
      remove && original
        ? original
        : {
            ...working,
            name: working.name.trim(),
            notes: working.notes.trim(),
            guest_count: working.guest_count.trim(),
          };
    void commit({
      item,
      revision,
      action: remove ? "delete" : original ? "edit" : "add",
      index: original ? value.findIndex((row) => row.key === original.key) : value.length,
    });
  }
  return (
    <div ref={list} tabIndex={-1}>
      <FunctionList value={value} onEdit={open} onAdd={() => open()} pending={pending || refreshFailed} />
      {refreshFailed && (
        <div role="alert" className={s.error}>
          Saved. Reload the event to see the latest details.
          <TextAction disabled={pending} onClick={reload}>
            Reload event
          </TextAction>
        </div>
      )}
      {!editing && error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {editing &&
        createPortal(
          <FunctionEditor
            origin={origin}
            original={editing.original}
            value={editing.value}
            onChange={(item) => setEditing({ ...editing, value: item })}
            onSave={() => finish(false)}
            onBack={() => {
              setEditing(undefined);
              setError(undefined);
            }}
            onDelete={origin === "saved" && value.length === 1 ? undefined : () => finish(true)}
            pending={pending}
            error={error}
          />,
          editing.host,
        )}
      <Toast
        message={undo ? deletionMessage(undo.item.name) : null}
        action={
          undo
            ? {
                label: "Undo",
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
