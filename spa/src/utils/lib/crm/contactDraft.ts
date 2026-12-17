import { normalizePhone } from "./contracts";

export type ContactDraft = {
  key: string;
  full_name: string;
  phone: string;
  relationship: string;
  customRole?: boolean;
  is_primary: boolean;
  // Confirmed reuse during intake, or an already linked person when editing.
  // Never infer this from a phone number. The key identifies the membership.
  existing_person_id?: string;
};
export type ContactEdit =
  | { kind: "save"; person: ContactDraft }
  | { kind: "remove"; key: string; recipients: Record<string, string> };

export function mobile(value: string) {
  try {
    return normalizePhone(value);
  } catch {
    return null;
  }
}

export function validRole(person: ContactDraft) {
  return !person.customRole || !!person.relationship.trim();
}

export function validContact(person: ContactDraft) {
  return !!person.full_name.trim() && !!mobile(person.phone) && validRole(person);
}

export function newContact(): ContactDraft {
  return {
    key: crypto.randomUUID(),
    full_name: "",
    phone: "",
    relationship: "",
    is_primary: false,
  };
}

export function editContacts(
  contacts: ContactDraft[],
  edit: ContactEdit,
) {
  if (edit.kind === "remove") {
    const removed = contacts.find((c) => c.key === edit.key);
    if (!removed || removed.is_primary) throw new Error("Choose a different primary first.");
    const remaining = contacts.filter((c) => c !== removed);
    return { contacts: remaining };
  }
  const { person } = edit;
  if (!validContact(person)) throw new Error("Check the name and mobile number.");
  const old = contacts.find((c) => c.key === person.key);
  const updated = { ...person, is_primary: person.is_primary || !!old?.is_primary };
  if (old && (old.full_name !== person.full_name || mobile(old.phone) !== mobile(person.phone))) {
    delete updated.existing_person_id;
  }
  const next = contacts.map((c) =>
    c === old ? updated : updated.is_primary && c.is_primary ? { ...c, is_primary: false } : c,
  );
  if (!old) next.push(updated);
  return { contacts: next.sort((a, b) => Number(b.is_primary) - Number(a.is_primary)) };
}
