import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import {
  PersonRow,
  BottomSheet,
  Button,
  CheckboxTile,
  FormHint,
  Header,
  MobileLayout,
  ReviewRow,
  ReviewSection,
  SegmentedControl,
  SelectField,
  StepProgress,
  Tabs,
  TextAction,
  TextAreaField,
  TextField,
  Toast,
} from "../../src/components/crm/ui";

const channels = ["Call", "WhatsApp", "Walk-in", "Other"].map((value) => ({
  label: value,
  value,
}));
const contact = "Meera Iyer";
const note = "Include valet parking and kitchen";
const longName = "மீனா ராமநாதன் · Ananya Krishnamurthy Narayanan";

function Budget({
  notes,
  edit,
  long,
}: {
  notes: string;
  edit: () => void;
  long?: boolean;
}) {
  return (
    <ReviewSection
      title="Budget and quote"
      action={
        <TextAction aria-label="Edit budget and quote" onClick={edit}>
          Edit
        </TextAction>
      }
    >
      <ReviewRow label="Budget" value="₹3,00,000" />
      <ReviewRow
        label="Quoted amount"
        value={long ? "₹12,34,567.89 + 18% GST" : "Not quoted yet"}
      />
      <ReviewRow label="Notes" value={notes || "No notes"} />
    </ReviewSection>
  );
}

export function Intake({
  back,
  initial,
}: {
  back: () => void;
  initial: "Intake" | "Empty" | "Invalid";
}) {
  const empty = initial === "Empty";
  const [name, setName] = useState(empty ? "" : contact);
  const [mobile, setMobile] = useState(
    empty ? "" : initial === "Invalid" ? "123" : "0000000482",
  );
  const [channel, setChannel] = useState<string | null>(
    empty ? null : "WhatsApp",
  );
  const [relationship, setRelationship] = useState(empty ? "" : "Bride");
  const [source, setSource] = useState(empty ? "" : "Google");
  const [received, setReceived] = useState("2026-12-16");
  const [touched, touch] = useState(initial === "Invalid");
  const [step, setStep] = useState(1);
  const [notes, setNotes] = useState(note);
  const [venue, setVenue] = useState(false);
  const layout = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (layout.current) layout.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  const validPhone = /^[0-9]{10}$/.test(mobile);
  const valid = !!name.trim() && validPhone;
  return (
    <MobileLayout
      ref={layout}
      header={
        <Header
          titleRef={heading}
          title={
            [
              "Primary contact",
              "Add function",
              "Budget and quote",
              "Review the event",
            ][step - 1]
          }
          onBack={() => (step === 1 ? back() : setStep(step - 1))}
        />
      }
      bottom={
        <Button
          disabled={!valid}
          onClick={() => (step === 4 ? back() : setStep(step + 1))}
        >
          {["Next", "Save function", "Review", "Finish example"][step - 1]}
        </Button>
      }
    >
      <StepProgress current={step} total={4} />
      {step === 1 && (
        <>
          <FormHint>
            {valid
              ? "Start with the person we should call first."
              : "Enter a name and valid mobile number to unlock the next step."}
          </FormHint>
          <TextField
            label="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter a name"
          />
          <TextField
            label="Mobile number"
            type="tel"
            inputMode="numeric"
            leading="+91"
            value={mobile}
            placeholder="Enter 10 digits"
            onChange={(e) => setMobile(e.target.value)}
            onBlur={() => touch(true)}
            error={
              touched && !validPhone
                ? "Enter all 10 digits after +91. Leave out spaces and the country code."
                : undefined
            }
          />
          <SelectField
            label="Relationship to the couple"
            value={relationship}
            onChange={(e) => setRelationship(e.target.value)}
          >
            <option value="">Choose if known</option>
            <option>Bride</option>
            <option>Planner</option>
          </SelectField>
          <TextAction disabled>＋ Add contact</TextAction>
          <SegmentedControl
            label="How did they contact us?"
            options={channels}
            value={channel}
            onChange={setChannel}
          />
          <SelectField
            label="How did they hear about us?"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="">Choose if known</option>
            <option>Google</option>
            <option>Referral</option>
          </SelectField>
          <TextField
            label="Date received"
            type="date"
            value={received}
            onChange={(e) => setReceived(e.target.value)}
          />
        </>
      )}
      {step === 2 && (
        <>
          <TextField label="Function" value="Wedding" readOnly />
          <CheckboxTile
            label="Glass House"
            checked={venue}
            onChange={(e) => setVenue(e.target.checked)}
          />
        </>
      )}
      {step === 3 && (
        <>
          <TextField label="Customer budget" value="₹3,00,000" readOnly />
          <TextField
            label="Quoted amount"
            placeholder="Not quoted yet"
            value=""
            readOnly
          />
          <TextAreaField
            label="Notes · Optional"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </>
      )}
      {step === 4 && (
        <>
          <ReviewSection
            title="Contacts"
            action={<TextAction onClick={() => setStep(1)}>Edit</TextAction>}
          >
            <ReviewRow
              label={name}
              value={"Primary · +91 ••••• ••" + mobile.slice(-3)}
            />
          </ReviewSection>
          <ReviewSection title="1 function">
            <ReviewRow
              label="Wedding"
              value={venue ? "Glass House" : "Venue unknown"}
            />
          </ReviewSection>
          <Budget notes={notes} edit={() => setStep(3)} />
        </>
      )}
    </MobileLayout>
  );
}

export function SavedEvent({
  back,
  long,
  failOnce,
}: {
  back: () => void;
  long?: boolean;
  failOnce?: boolean;
}) {
  const [tab, setTab] = useState<"details" | "progress">("details");
  const [notes, setNotes] = useState(note);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [previous, setPrevious] = useState<string | null>(null);
  const shouldFail = useRef(failOnce);
  const timer = useRef<number>();
  useEffect(() => () => clearTimeout(timer.current), []);
  function edit() {
    clearTimeout(timer.current);
    setPrevious(null);
    setDraft(notes);
    setError(false);
    setOpen(true);
  }
  function save() {
    if (pending) return;
    setPending(true);
    timer.current = window.setTimeout(() => {
      setPending(false);
      if (shouldFail.current) {
        shouldFail.current = false;
        setError(true);
        return;
      }
      setPrevious(notes);
      setNotes(draft);
      setOpen(false);
      timer.current = window.setTimeout(() => setPrevious(null), 5000);
    }, 900);
  }
  const name = long ? longName : contact;
  const details = (
    <>
      <ReviewSection title="Wedding · 12–14 Feb 2027">
        <ReviewRow label="Stage" value="New inquiry" />
        <ReviewRow label="Quoted amount" value="₹3,25,000 + GST" />
      </ReviewSection>
      <ReviewSection title="Contacts · 3">
        <PersonRow
          name={name}
          initials="MI"
          detail="Bride · Primary · +91 ••••• ••482"
          caption="Last contacted 15 Dec · 4:30 pm"
        />
        <PersonRow
          name="Rohan Iyer"
          initials="RI"
          detail="Brother · +91 ••••• ••615"
          caption="Last contacted 4 days ago"
        />
        <PersonRow
          name="Nisha Shah"
          initials="NS"
          detail="Planner · +91 ••••• ••793"
          caption="No WhatsApp messages"
        />
      </ReviewSection>
      <ReviewSection title="3 functions · February 2027">
        <ReviewRow label="1 · Haldi" value="12 Feb · 60 guests" />
        <ReviewRow label="2 · Sangeet" value="13 Feb · 100 guests" />
        <ReviewRow label="3 · Wedding" value="14 Feb · 120 guests" />
      </ReviewSection>
      <Budget notes={notes} edit={edit} long={long} />
    </>
  );
  return (
    <MobileLayout header={<Header title={name} onBack={back} />}>
      <Tabs
        label="Event"
        value={tab}
        onChange={setTab}
        items={[
          { key: "details", label: "Event details", panel: details },
          {
            key: "progress",
            label: "Progress updates",
            panel: <FormHint>No updates yet.</FormHint>,
          },
        ]}
      />
      <BottomSheet
        open={open}
        onDismiss={() => setOpen(false)}
        title="Budget and quote"
        pending={pending}
        footer={
          <>
            <Button pending={pending} onClick={save}>
              {error ? "Retry" : "Done"}
            </Button>
            <Button
              disabled={pending}
              tone="secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
          </>
        }
      >
        <TextAreaField
          label="Notes"
          rows={3}
          disabled={pending}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        {error && !pending && (
          <p role="alert">Couldn’t update notes. Your draft is still here.</p>
        )}
        {pending && <p role="status">Saving…</p>}
      </BottomSheet>
      <Toast
        message={previous !== null ? "Notes updated" : null}
        action={{
          label: "Undo",
          onClick: () => {
            if (previous !== null) setNotes(previous);
            setPrevious(null);
            clearTimeout(timer.current);
          },
        }}
      />
    </MobileLayout>
  );
}
