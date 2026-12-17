import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { fields, needsCheck, type Reading, type ScanDraftV2 } from "../../../utils/lib/crm/scan";
import { sides, type Side } from "../../../utils/lib/crm/photos";
import {
  BottomSheet,
  Button,
  Header,
  MobileLayout,
  PersonRow,
  ReviewRow,
  ReviewSection,
  SelectField,
  TextAction,
} from "../ui";
import { Photo, label } from "./Photo";
import type { PhotoDraft } from "./usePhotos";
import s from "./photos.module.css";

type Answers = Record<string, Reading | undefined>;
type Block = { title: string; labels: Record<string, string>; values: Answers };

function sections(scan: ScanDraftV2) {
  const blocks: Block[] = [];
  scan.functions.forEach((values, i) => {
    blocks.push({ title: "Paper function " + (i + 1), labels: fields.functions, values });
  });
  if (!scan.functions.length) blocks.push({ title: "Functions", labels: fields.functions, values: {} });
  const { budget, next_promise, notes, ...inquiry } = scan.inquiry;
  blocks.push({
    title: "Budget and quote",
    labels: { budget: "Customer budget", ...fields.quote },
    values: { budget, ...scan.quote },
  });
  scan.prices.forEach((values, i) =>
    blocks.push({ title: "Written price " + (i + 1), labels: fields.prices, values }),
  );
  if (next_promise || !scan.next_steps.length)
    blocks.push({ title: "Next steps", labels: { next_promise: "Promise" }, values: { next_promise } });
  scan.next_steps.forEach((values, i) =>
    blocks.push({ title: "Next step " + (i + 1), labels: fields.next_steps, values }),
  );
  scan.progress.forEach((values, i) =>
    blocks.push({ title: "Progress update " + (i + 1), labels: fields.progress, values }),
  );
  blocks.push(
    { title: "Inquiry details", labels: fields.inquiry, values: inquiry },
    { title: "Handwritten notes", labels: { notes: "Notes" }, values: { notes } },
  );
  return blocks;
}

type Props = {
  reading: ScanDraftV2;
  draft: PhotoDraft;
  backRef?: React.Ref<() => void>;
  onBack: () => void;
  onContinue: (primary: number) => void;
  canImport: boolean;
};

export function ScanReview({ reading, draft, backRef, onBack, onContinue, canImport }: Props) {
  const [side, setSide] = useState<Side>();
  const [primary, setPrimary] = useState(reading.contacts.length > 1 ? "" : "0");
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);
  useImperativeHandle(backRef, () => (side ? () => setSide(undefined) : onBack));
  const blocks = sections(reading);
  const checks = [...blocks.map((b) => b.values), ...reading.contacts].reduce(
    (total, values) => total + Object.entries(values).filter(([key, v]) => v && needsCheck(key, v)).length,
    reading.contacts.filter((c) => !c.phone).length,
  );
  const page = side && draft.pages[side];
  const other = side === "front" ? "back" : "front";
  return (
    <MobileLayout
      header={<Header titleRef={title} title="Review the form" onBack={onBack} />}
      bottom={
        <Button disabled={canImport && !primary} onClick={() => onContinue(Number(primary))}>
          {canImport ? "Continue" : "Return to details"}
        </Button>
      }
    >
      <div className={s.row}>
        <strong className={s.check}>
          {checks ? checks + (checks === 1 ? " item" : " items") + " to check" : "Check the details"}
        </strong>
        <TextAction onClick={() => setSide("front")}>View both photos</TextAction>
      </div>
      {sides.map(
        (page) =>
          reading.pages[page] === "unreadable" && (
            <p className={s.check} key={page}>
              {label[page]} page unreadable. Go back to retry or fill it in by hand.
            </p>
          ),
      )}
      {!canImport && <p className={s.muted}>For comparison only. Your entries will stay as you left them.</p>}
      {canImport && reading.contacts.length > 1 && (
        <SelectField label="Primary contact" value={primary} onChange={(e) => setPrimary(e.target.value)}>
          <option value="">Choose a contact</option>
          {reading.contacts.map((c, i) => (
            <option key={i} value={i}>
              {i + 1} · {c.full_name?.raw || c.phone?.raw || "Name unclear"}
            </option>
          ))}
        </SelectField>
      )}
      {!reading.contacts.length && <p className={s.muted}>No contacts read. Enter a contact in details.</p>}
      {reading.contacts.map((contact, i) => {
        const name = contact.full_name?.raw || "Contact " + (i + 1);
        const initials = name
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => Array.from(word)[0])
          .join("")
          .toUpperCase();
        return (
          <PersonRow
            key={i}
            initials={initials}
            name={
              <>
                {name}
                {contact.full_name?.uncertain && <span className={s.check}> · Unclear</span>}
              </>
            }
            detail={
              <span className={s.check}>
                Check · {contact.phone?.raw || "Mobile missing"}
                {contact.phone?.uncertain && " · Unclear"}
              </span>
            }
            caption={
              contact.relationship &&
              contact.relationship.raw + (contact.relationship.uncertain ? " (unclear)" : "")
            }
          />
        );
      })}
      {blocks.map(({ title, labels, values }) => {
        const keys = Object.keys(labels).filter((key) => values[key]);
        const source = values[keys[0]]?.side;
        const page = source && keys.every((k) => values[k]?.side === source) ? label[source] : null;
        return (
          <ReviewSection key={title} title={title} action={page && <small className={s.muted}>{page}</small>}>
            {keys.length === 0 && <p className={s.muted}>Not provided</p>}
            {keys.map((key) => {
              const cell = values[key];
              return (
                <ReviewRow
                  key={key}
                  label={labels[key]}
                  flagged={!cell || needsCheck(key, cell)}
                  value={
                    cell ? (
                      <span className={s.transcript}>
                        {cell.raw}
                        {cell.uncertain && " · Unclear"} {!page && <small>{label[cell.side]}</small>}
                      </span>
                    ) : (
                      "Not provided"
                    )
                  }
                />
              );
            })}
          </ReviewSection>
        );
      })}
      <ReviewSection
        title="Original photos"
        action={<TextAction onClick={() => setSide("front")}>View both</TextAction>}
      >
        {canImport && (
          <p className={s.muted}>
            Continue to edit contacts, inquiry, functions, services and pricing. Unclear fields stay blank.
            Check the quoted amount against the original. If several prices appear, enter the confirmed
            amount yourself. Only an explicit Yes requests an overnight stay.
            Written actions and updates are for comparison only. The photos are saved with the event.
            Set reminders yourself.
          </p>
        )}
      </ReviewSection>
      <BottomSheet
        open={!!side}
        title={side ? label[side] + " of form" : "Original photos"}
        onDismiss={() => setSide(undefined)}
      >
        {side && page?.state === "ready" && (
          <div className={s.frame}>
            <Photo image={page.image} alt={label[side] + " of form"} />
          </div>
        )}
        <Button tone="secondary" onClick={() => setSide(other)}>
          View {other} page
        </Button>
      </BottomSheet>
    </MobileLayout>
  );
}
