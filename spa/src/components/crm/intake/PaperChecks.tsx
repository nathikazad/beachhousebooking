import React from "react";
import type { IntakeDraft } from "../../../utils/lib/crm/intake";
import type { Side } from "../../../utils/lib/crm/photos";
import { label } from "../photos/Photo";
import { ReviewRow, TextAction } from "../ui";
import s from "./intake.module.css";

// Identify the original paper row once at import. Editing a name, changing
// primary or sorting functions by date must never move a check to another row.
export type PaperCheck = {
  id: string;
  group: string;
  field: string;
  raw: string;
  side: Side;
  uncertain: boolean;
  subject?:
    | { kind: "contact" | "function"; key: string }
    | { kind: "stay"; key: string; paperNumber: number; stayKey: string | null };
};

export function visibleChecks(items: PaperCheck[], draft: IntakeDraft) {
  return items.flatMap((item) => {
    const subject = item.subject;
    if (!subject) return [item];
    // Retain checks in the session for Undo, but don't block a deleted contact or function.
    if (subject.kind === "contact") {
      const contact = draft.contacts.find((c) => c.key === subject.key);
      if (!contact) return [];
      return [{ ...item, group: [item.group, contact.full_name.trim()].filter(Boolean).join(" · ") }];
    }
    const row = draft.functions.find((f) => f.key === subject.key);
    if (!row) return [];
    const parts = [item.group, row.name.trim()];
    if (subject.kind === "stay") {
      parts.push("Paper stay " + subject.paperNumber);
      const stays = row.stays ?? [];
      const index = stays.findIndex((s) => s.key === subject.stayKey);
      if (subject.stayKey === null) parts.push("Not imported");
      else if (index < 0) parts.push("Removed from draft");
      else parts.push("Draft stay " + (index + 1), stays[index].property.trim() || "Property pending");
    }
    return [{ ...item, group: parts.filter(Boolean).join(" · ") }];
  });
}

export function PaperChecks({
  items,
  checked,
  onCheck,
  onView,
  changed,
}: {
  items: PaperCheck[];
  checked: ReadonlySet<string>;
  onCheck: (id: string, checked: boolean) => void;
  onView: (side: Side) => void;
  changed: boolean;
}) {
  if (!items.length) return null;
  const remaining = items.filter((item) => !checked.has(item.id)).length;
  return (
    <details className={s.checks}>
      <summary>
        <span role="status">
          {remaining ? remaining + (remaining === 1 ? " item" : " items") + " to check" : "All items checked"}
        </span>
      </summary>
      <p>
        Compare each entry with the form. Correct the details below or leave unknown answers blank. Checking a
        box won’t copy any text.
      </p>
      {items.map((item) => (
        <div key={item.id} className={s.check}>
          <strong>{item.group}</strong>
          <ReviewRow flagged={!checked.has(item.id)} label={item.field} value={item.raw} />
          <div>
            <label>
              <input
                type="checkbox"
                checked={checked.has(item.id)}
                aria-label={"Checked " + item.group + " · " + item.field}
                onChange={(event) => onCheck(item.id, event.target.checked)}
              />
              Checked
            </label>
            {changed ? (
              <span>Earlier {item.side} page</span>
            ) : (
              <TextAction onClick={() => onView(item.side)}>
                View {label[item.side].toLowerCase()} page
              </TextAction>
            )}
          </div>
          {item.uncertain && <small>Unclear on paper</small>}
        </div>
      ))}
    </details>
  );
}
