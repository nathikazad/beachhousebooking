import type { IntakeDraft } from "../../../utils/lib/crm/intake";
import { fields, needsCheck, type ScanDraftV1, type Reading } from "../../../utils/lib/crm/scan";
import { scannedStayKey } from "../../../utils/lib/crm/scanIntake";
import type { PaperCheck } from "./PaperChecks";

// Called once against the unsorted seeded arrays. Later readings are never
// allowed to supply field identities for the draft under correction.
export function scanChecks(reading: ScanDraftV1, draft: IntakeDraft) {
  const items: PaperCheck[] = [];
  function add(
    group: string,
    labels: Record<string, string>,
    values: Record<string, Reading | undefined>,
    subject?: PaperCheck["subject"],
  ) {
    const idGroup = subject?.kind === "stay" ? group + " · Stay " + subject.paperNumber : group;
    for (const [key, cell] of Object.entries(values)) {
      if (cell && needsCheck(key, cell))
        items.push({
          id: idGroup + "/" + key,
          group,
          field: labels[key],
          subject,
          ...cell,
        });
    }
  }
  add("Inquiry", fields.inquiry, reading.inquiry);
  reading.contacts.forEach((row, i) =>
    add("Paper contact " + (i + 1), fields.contacts, row, { kind: "contact", key: draft.contacts[i].key }),
  );
  reading.functions.forEach(({ stays, ...row }, i) => {
    const subject = { kind: "function" as const, key: draft.functions[i].key };
    const group = "Paper function " + (i + 1);
    add(group, fields.functions, row, subject);
    stays.forEach((stay, j) =>
      add(group, fields.stays, stay, {
        kind: "stay",
        key: subject.key,
        paperNumber: j + 1,
        stayKey: scannedStayKey(subject.key, stay, j),
      }),
    );
  });
  reading.quotes.forEach((row, i) => add("Paper option " + (i + 1), fields.quotes, row));
  reading.next_steps.forEach((row, i) => add("Written action " + (i + 1), fields.next_steps, row));
  reading.progress.forEach((row, i) => add("Written update " + (i + 1), fields.progress, row));
  return items;
}
