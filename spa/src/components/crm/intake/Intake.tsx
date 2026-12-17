import { dismissDropdown } from "../ui/Dropdown";
import { dismissContactScreen } from "../contacts/controls";
import React, { useEffect, useRef, useState } from "react";
import type { NextRouter } from "next/router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CrmInputError, progressExcess } from "../../../utils/lib/crm/contracts";
import {
  inquiryDetails,
  newIntake,
  removeIntakeOption,
  toInquiryCommand,
  type InquiryCommand,
  type IntakeDraft,
} from "../../../utils/lib/crm/intake";
import { listActiveStaff } from "../../../utils/lib/crm/reads";
import { dismissQuoteDialog } from "../quotes/QuoteOptionForm";
import {
  Button,
  BottomSheet,
  Header,
  MobileLayout,
  StepProgress,
  TextAreaField,
  FormHint,
  TextAction,
} from "../ui";
import { ModalVisibility } from "../ui/feedback";
import { restoreFocus } from "../ui/layout";
import { PricingFields } from "../pricing/PricingFields";
import { pricingErrors } from "../../../utils/lib/crm/pricing";
import { validSource } from "../../../utils/lib/crm/inquirySource";
import { validContact } from "../../../utils/lib/crm/contactDraft";
import { ScanCamera } from "../photos/ScanCamera";
import { sameSelection, type ScanDraftV1 } from "../../../utils/lib/crm/scan";
import { startScannedIntake, paperQuotes } from "../../../utils/lib/crm/scanIntake";
import type { PhotoSelection, Side } from "../../../utils/lib/crm/photos";
import { PaperChecks, visibleChecks } from "./PaperChecks";
import { PaperReferences } from "./PaperReferences";
import { scanChecks } from "./scanChecks";
import { PhotoStatus } from "../photos/IntakeCamera";
import { DraftOriginals, ViewOriginals } from "../photos/DraftOriginals";
import { usePhotos } from "../photos/usePhotos";
import { ContactEditor, InquiryFields } from "./ContactEditor";
import { DraftFunctions, dismissFunctionDialog } from "../functions";
import { FollowUpForm, type Staff } from "./FollowUpForm";
import { REPEAT_TAP_MS, useRepeatGuard } from "./useRepeatGuard";
import { EventReview, type Section } from "./Review";
import { ProgressCount } from "../progress/ProgressCount";
import { RemoveOptionSheet } from "./RemoveOptionSheet";
import { MatchReview } from "../match/MatchReview";
import type { Matches, MatchDecision } from "../../../utils/lib/crm/matching";
import { submitEvent, lookupMatches } from "./save";
import s from "./intake.module.css";

type Step = "function" | "review" | "follow" | Section;
const steps: readonly Step[] = ["contact", "function", "budget", "review", "follow"];
const titles = {
  inquiry: "Inquiry details",
  reminders: "Next steps",
  progress: "Progress update",
  contact: "Primary contact",
  function: "Functions",
  budget: "Budget and quote",
  review: "Review the event",
  follow: "Plan follow-up",
};
const nextLabels = {
  inquiry: "Done",
  reminders: "Done",
  progress: "Done",
  contact: "Next",
  function: "Next",
  budget: "Review",
  review: "Continue",
  follow: "Save event",
};

type Submission =
  | { kind: "editing" }
  | { kind: "uncertain"; command: InquiryCommand }
  | { kind: "conflict"; id: string }
  | { kind: "saved"; id: string };

type Props = {
  scan?: boolean;
  listVersion?: number;
  router?: Pick<NextRouter, "beforePopState" | "asPath">;
  staff: Staff;
  client: SupabaseClient;
  recheck: () => void;
  onSaved: (id: string) => Promise<void>;
  onCancel: () => void;
  onOpen: (id: string) => void;
};
export function Intake({
  scan = false,
  staff,
  client,
  recheck,
  router,
  listVersion,
  onSaved,
  onCancel,
  onOpen,
}: Props) {
  const visible = React.useContext(ModalVisibility);
  const [draft, setDraft] = useState(() => newIntake(new Date(), staff.id));
  const noteField = useRef<HTMLTextAreaElement>(null);
  const noteGroup = useRef<HTMLDivElement>(null);
  const noteCountId = React.useId();
  const [wasTooLong, setWasTooLong] = useState(false);
  const tooLong = progressExcess(draft.progress_note) > 0;
  const photos = usePhotos({ staff, client, recheck });
  const initial = useRef(draft);
  const [reading, setReading] = useState<ScanDraftV1>();
  const [source, setSource] = useState<{
    reading: ScanDraftV1;
    options: ReturnType<typeof paperQuotes>;
    checks: ReturnType<typeof scanChecks>;
  }>();
  const [checked, setChecked] = useState(new Set<string>());
  // Undefined for manual intake, null when staff have confirmed removal of all originals.
  const [checkedPhotos, setCheckedPhotos] = useState<PhotoSelection | null>();
  const changedPhotos =
    checkedPhotos !== undefined &&
    (checkedPhotos === null ? photos.present.length > 0 : !sameSelection(checkedPhotos, photos.selection));
  const currentReading = reading && sameSelection(reading.photos, photos.selection) ? reading : undefined;
  useEffect(() => {
    if (reading && !currentReading) setReading(undefined);
  }, [reading, currentReading]);
  // Later readings belong to the comparison screen only. Checks, references
  // and suggestions always describe the same imported rows.
  const imported = source && sameSelection(source.reading.photos, photos.selection) ? source : undefined;
  const checks = source ? visibleChecks(source.checks, draft) : [];
  const allChecked = !changedPhotos && checks.every((item) => checked.has(item.id));
  const [original, setOriginal] = useState<Side>();
  // The viewer is a sibling of the editor dialogs. Let the nested editor
  // resume on top after the staff gate temporarily detaches the private form.
  useEffect(() => {
    if (!visible) setOriginal(undefined);
  }, [visible]);
  const cameraBack = useRef<() => void>(null);
  const [camera, setCamera] = useState<"initial" | "review" | null>(scan ? "initial" : null);
  const [step, setStep] = useState<Step>("contact");
  const [beforeEdit, setBeforeEdit] = useState<IntakeDraft>();
  const [removingOption, setRemovingOption] = useState<string>();
  const focusOffer = useRef(false);
  const [team, setTeam] = useState<Staff[]>([staff]);
  const [teamError, setTeamError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | { message: string; action: string }>("");
  const [discard, setDiscard] = useState(false);
  const [review, setReview] = useState<Matches>();
  const [confirmed, setConfirmed] = useState<{
    matches: Matches;
    decision: MatchDecision;
  }>();
  const [correction, setCorrection] = useState<string>();
  const phone = useRef<HTMLInputElement>(null);
  const updating = confirmed?.decision.event.kind === "update";
  const [submission, setSubmission] = useState<Submission>({ kind: "editing" });
  const retry = submission.kind === "uncertain" ? submission.command : undefined;
  const conflict = submission.kind === "conflict" ? submission.id : undefined;
  const saved = submission.kind === "saved" ? submission.id : undefined;
  // The footer under the rep's finger changes from Continue to Save.
  const [saveReady, setSaveReady] = useState(false);
  useEffect(() => {
    if (camera || step !== "follow") {
      setSaveReady(false);
      return;
    }
    const timer = setTimeout(() => setSaveReady(true), REPEAT_TAP_MS);
    return () => clearTimeout(timer);
  }, [step, camera]);
  const busy = useRef(false);
  const active = useRef(true);
  const title = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<Section>();
  const inquiry = useRef<HTMLButtonElement>(null);
  const [reviewActions] = useState(() => ({
    contact: React.createRef<HTMLButtonElement>(),
    inquiry: React.createRef<HTMLButtonElement>(),
    budget: React.createRef<HTMLButtonElement>(),
    reminders: React.createRef<HTMLButtonElement>(),
    progress: React.createRef<HTMLButtonElement>(),
  }));
  const layout = useRef<HTMLDivElement>(null);
  const guardQuoteTap = useRepeatGuard(layout, step === "budget" && !camera);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    listActiveStaff(client)
      .then((rows) => {
        if (!current) return;
        if (!rows.some((row) => row.id === staff.id)) {
          setTeamError(true);
          recheck();
          return;
        }
        setTeam(rows);
        setTeamError(false);
      })
      .catch(() => {
        if (current) setTeamError(true);
      });
    return () => {
      current = false;
    };
  }, [client, staff.id, refresh, recheck, listVersion]);
  useEffect(() => {
    if (step === "review" && returnTo.current) {
      const action = reviewActions[returnTo.current];
      returnTo.current = undefined;
      action.current?.focus({ preventScroll: true });
      action.current?.scrollIntoView?.({ block: "center" });
      return;
    }
    if (step === "inquiry" && inquiry.current) {
      inquiry.current.focus({ preventScroll: true });
      inquiry.current.scrollIntoView?.({ block: "center" });
      return;
    }
    if (correction) phone.current?.focus({ preventScroll: true });
    else title.current?.focus({ preventScroll: true });
    if (layout.current) layout.current.scrollTop = 0;
  }, [step, review, correction, camera, reviewActions]);

  const index = steps.indexOf(step);
  const requiresExplicitSave = step === "follow";
  const progress = !source && !beforeEdit && step !== "follow" && (
    <StepProgress current={index + 1} total={steps.indexOf("follow")} />
  );
  let action = beforeEdit ? "Done" : nextLabels[step];
  if (retry) action = "Retry save";
  if (saved) action = "Open Events";
  if (pending) action = step === "follow" ? "Saving…" : "Checking…";
  const hasFunctions = draft.functions.length > 0 && draft.functions.every((f) => f.name.trim());
  const contactsValid =
    draft.contacts.every(validContact) && draft.contacts.filter((c) => c.is_primary).length === 1;
  const inquiryValid = !!(draft.received_on && validSource(draft));
  function updateFunctions(functions: IntakeDraft["functions"]) {
    setDraft((current) => ({ ...current, functions }));
  }
  const editing = draft.contacts.find((c) => c.key === correction);
  const locked = pending || photos.discarding || submission.kind !== "editing";
  useEffect(() => {
    if (!locked && !camera && changedPhotos && step === "follow") {
      setConfirmed(undefined);
      setStep("review");
      setError("");
    }
  }, [locked, camera, changedPhotos, step]);
  const pricing = pricingErrors(draft);
  const assigned = [
    ...(updating ? [] : [draft.owner_staff_id]),
    ...draft.follow_ups.map((f) => f.assignee_staff_id),
  ].every((id) => team.some((rep) => rep.id === id));
  const complete =
    allChecked &&
    !tooLong &&
    hasFunctions &&
    contactsValid &&
    inquiryValid &&
    !pricing.budget &&
    !pricing.estimate;
  const remindersReady =
    draft.follow_ups.length > 0 &&
    draft.follow_ups.every(
      (f) => f.due_date && f.due_time && draft.contacts.some((c) => c.key === f.recipient_key),
    );
  const valid = {
    contact: contactsValid && (!!beforeEdit || inquiryValid),
    inquiry: inquiryValid,
    progress: !tooLong,
    reminders: remindersReady,
    function: hasFunctions,
    budget: !pricing.budget && !pricing.estimate,
    review: complete,
    follow:
      !!saved ||
      !!retry ||
      (complete && saveReady && (!photos.present.length || !!photos.selection) && assigned && remindersReady),
  };

  function go(next: Step) {
    if (next === "follow") setSaveReady(false);
    else setConfirmed(undefined);
    setReview(undefined);
    setCorrection(undefined);
    setStep(next);
    setError("");
  }
  function edit(section: Section) {
    returnTo.current = section;
    setBeforeEdit(draft);
    go(section);
  }
  function back() {
    if (locked || busy.current) return;
    if (removingOption) return setRemovingOption(undefined);
    if (camera) return cameraBack.current?.();
    if (review) return go("review");
    if (beforeEdit) {
      setDraft(beforeEdit);
      setBeforeEdit(undefined);
      go("review");
    } else if (index === 0 || (source && step === "review")) setDiscard(true);
    else go(index < 0 ? "review" : steps[index - 1]);
  }

  // A hardware Back can leave the route without using the header.
  useEffect(() => {
    if (!router || saved) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      history.forward();
      // Staff checks temporarily close dialogs and detach the private form.
      if (!visible) return false;
      if (original) setOriginal(undefined);
      else if (!dismissDropdown() && !dismissContactScreen() && !dismissQuoteDialog() && !dismissFunctionDialog()) back();
      return false;
    });
    return () => {
      window.removeEventListener("beforeunload", warn);
      router.beforePopState(() => true);
    };
  });

  async function advance() {
    if (busy.current || !valid[step] || conflict) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      if (saved) return await onSaved(saved);
      if (step === "review") {
        const matches = await lookupMatches(client, staff, draft.contacts);
        if (!active.current) return;
        if (!matches) {
          setError("Check your staff access before continuing.");
          recheck();
          return;
        }
        if (matches.people.length) {
          setReview(matches);
          return;
        }
      }
      if (step !== "follow") {
        go(beforeEdit || index < 0 ? "review" : steps[index + 1]);
        setBeforeEdit(undefined);
        return;
      }
      const command = retry ?? {
        ...toInquiryCommand(draft, confirmed?.decision),
        photos: photos.selection,
      };
      // The response can be lost after commit. Never re-check our own newly
      // created phone or change the command while the outcome is uncertain.
      setSubmission({ kind: "uncertain", command });
      const outcome = await submitEvent(client, staff, command);
      if (!active.current) return;
      switch (outcome.kind) {
        case "saved":
          setSubmission({ kind: "saved", id: outcome.result.event_id });
          await onSaved(outcome.result.event_id);
          break;
        case "changed":
          setSubmission({ kind: "conflict", id: outcome.id });
          break;
        case "denied":
          setError("Check your staff access and try again.");
          recheck();
          break;
        case "too_large":
          setSubmission({ kind: "editing" });
          setError("This event is too large. Shorten the notes and try again.");
          break;
        case "photos_unavailable":
          setSubmission({ kind: "editing" });
          photos.restart();
          setError("The photo draft is no longer available. Check the uploads before saving again.");
          break;
        case "stale":
          setSubmission({ kind: "editing" });
          go("review");
          setError({
            message: "The matching contacts or events changed. Your draft is still here.",
            action: "Continue to check again.",
          });
          break;
        case "invalid":
          setSubmission({ kind: "editing" });
          setRefresh((n) => n + 1);
          setError(
            updating
              ? "Check the event details and follow-up assignments, then try again."
              : "Check the event details, owner and follow-up assignments, then try again.",
          );
          break;
        case "uncertain":
          setError("Couldn’t confirm the save. Retry to check this same event.");
      }
    } catch (cause) {
      if (cause instanceof CrmInputError) {
        setError("Check the contact, function and reminder details before saving.");
        return;
      }
      setError(
        step === "review"
          ? {
              message: "Couldn’t check these numbers. Your draft is still here.",
              action: "Select Continue to try again.",
            }
          : "Couldn’t confirm the save. Check your connection and try again.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (camera) {
    return (
      <ScanCamera
        session={{ staff, client, recheck }}
        reading={currentReading}
        onRead={setReading}
        onImport={
          !source && draft === initial.current && step === "contact" && !beforeEdit
            ? (next, primary) => {
                const seeded = startScannedIntake(draft, next, primary);
                setCheckedPhotos(next.photos);
                setSource({
                  reading: next,
                  options: paperQuotes(next),
                  checks: scanChecks(next, seeded),
                });
                setDraft(seeded);
                go("review");
                setCamera(null);
              }
            : undefined
        }
        backRef={cameraBack}
        draft={photos}
        onManual={() => setCamera(null)}
        onExit={() => (camera === "initial" ? onCancel() : setCamera(null))}
      />
    );
  }

  if (review)
    return (
      <MatchReview
        matches={review}
        contacts={draft.contacts}
        functions={draft.functions}
        pricing={draft}
        hasInquiryDetails={!!inquiryDetails(draft)}
        onBack={back}
        onCorrect={(key) => {
          setBeforeEdit(draft);
          go("contact");
          setCorrection(key);
        }}
        onContinue={(decision) => {
          setConfirmed({ matches: review, decision });
          go("follow");
        }}
      />
    );

  const alertText =
    typeof error === "string" ? error : tooLong ? error.message : `${error.message} ${error.action}`;
  const progressEditor = (
    <div ref={noteGroup} className={s.note}>
      <ProgressCount
        id={noteCountId}
        value={draft.progress_note}
        action="continue"
        corrected={wasTooLong && !tooLong}
      />
      <TextAreaField
        ref={noteField}
        label="Private progress update · Optional"
        hint="Only staff can see this. Your name and the time are added when you save the event."
        rows={step === "progress" ? 10 : 3}
        aria-describedby={noteCountId}
        aria-invalid={tooLong}
        value={draft.progress_note}
        onBlur={() => setWasTooLong(false)}
        onChange={(e) => {
          setWasTooLong(tooLong);
          setDraft({ ...draft, progress_note: e.target.value });
        }}
      />
    </div>
  );
  const form = (
    <MobileLayout
      ref={layout}
      header={
        <Header
          title={
            correction
              ? "Check phone number"
              : step === "contact" && draft.contacts.length > 1
                ? "Event contacts"
                : step === "review" && source
                  ? "Review the form"
                  : titles[step]
          }
          titleRef={title}
          onBack={locked ? undefined : back}
        />
      }
      bottom={
        <div className={s.stack}>
          {conflict ? (
            <>
              <p className={s.notice} role="alert">
                An earlier version was saved. Your latest changes are still here and haven’t been applied.
              </p>
              <Button
                onClick={() => {
                  if (window.confirm("Leave your unsaved changes and open the saved version?"))
                    onOpen(conflict);
                }}
              >
                Open saved event
              </Button>
            </>
          ) : (
            <>
              {error && (
                <p role="alert" className={s.error}>
                  {saved ? "Event saved. Open Events to view it." : alertText}
                </p>
              )}
              {(step === "review" || step === "progress") && tooLong ? (
                <Button
                  aria-describedby={noteCountId}
                  onClick={() => {
                    noteField.current?.focus({ preventScroll: true });
                    noteGroup.current?.scrollIntoView?.({ block: "start" });
                  }}
                >
                  Shorten private update
                </Button>
              ) : (
                <Button
                  type={requiresExplicitSave ? "button" : "submit"}
                  form="intake"
                  disabled={!valid[step]}
                  pending={pending}
                  onClick={(e) => {
                    // Enter in a picker can activate a form's default submit button.
                    // Require explicit Save activation and keep native date/time validation.
                    if (requiresExplicitSave && e.currentTarget.form?.reportValidity()) void advance();
                  }}
                >
                  {action}
                </Button>
              )}
            </>
          )}
        </div>
      }
    >
      {progress}
      <form
        id="intake"
        onSubmit={(e) => {
          e.preventDefault();
          if (!requiresExplicitSave) void advance();
        }}
      >
        <fieldset disabled={locked} className={s.stack}>
          <PhotoStatus draft={photos} onReview={() => setCamera("review")} />
          <ViewOriginals />
          {step === "contact" && !beforeEdit && !photos.present.length && (
            <TextAction onClick={() => setCamera("review")}>Scan a paper form</TextAction>
          )}
          {step === "review" && source && !photos.present.length && (
            <TextAction onClick={() => setCamera("review")}>Add photos</TextAction>
          )}
          {step === "contact" && draft.contacts.length > 1 && !contactsValid && (
            <FormHint>Edit each incomplete contact to add a name and valid mobile.</FormHint>
          )}
          {step === "contact" && (
            <ContactEditor
              contact={editing}
              phoneRef={phone}
              value={draft}
              onChange={setDraft}
              editingContacts={!!beforeEdit}
            />
          )}
          {step === "inquiry" && <InquiryFields inquiryRef={inquiry} value={draft} onChange={setDraft} />}
          {step === "reminders" && (
            <FollowUpForm
              layout={layout}
              remindersOnly
              value={draft}
              onChange={setDraft}
              team={team}
              staff={staff}
            />
          )}
          {step === "function" && (
            <DraftFunctions
              editorHost={layout}
              origin="intake"
              progress={progress}
              value={draft.functions}
              onChange={updateFunctions}
            />
          )}
          {step === "budget" && (
            <>
              <PricingFields
                suggestions={imported?.options}
                value={draft}
                onChange={(next) => setDraft({ ...draft, ...next })}
                draftActions={{
                  requestRemoval: (id, event) => {
                    guardQuoteTap(event);
                    setRemovingOption(id);
                  },
                  offerRef: (target) => {
                    if (!target || !focusOffer.current) return;
                    focusOffer.current = false;
                    restoreFocus(target);
                  },
                }}
              />
              <FormHint>You’ll set the reminder after reviewing the event.</FormHint>
            </>
          )}
          {step === "review" && (
            <>
              {changedPhotos && (
                <div className={s.notice}>
                  <p role="alert">
                    The original photos changed after reading. Check that these details still belong to this
                    inquiry. Your edits are unchanged.
                  </p>
                  {(!photos.present.length || photos.selection) && (
                    <TextAction onClick={() => setCheckedPhotos(photos.selection ?? null)}>
                      {photos.present.length ? "I checked the new photos" : "Continue without photos"}
                    </TextAction>
                  )}
                </div>
              )}
              {source && (
                <PaperChecks
                  items={checks}
                  checked={checked}
                  onView={setOriginal}
                  changed={!imported}
                  onCheck={(id, done) =>
                    setChecked((current) => {
                      const next = new Set(current);
                      if (done) next.add(id);
                      else next.delete(id);
                      return next;
                    })
                  }
                />
              )}
              <EventReview
                editorHost={layout}
                value={draft}
                onEdit={edit}
                team={team}
                actions={reviewActions}
                progress={progressEditor}
                onFunctionsChange={updateFunctions}
              />
              {imported && <PaperReferences reading={imported.reading} />}
              {!contactsValid && (
                <p className={s.error}>Check the name and mobile number for every contact.</p>
              )}
              {!!draft.functions.length && !hasFunctions && (
                <FormHint>Edit each unnamed function to enter its name.</FormHint>
              )}
              {!inquiryValid && <p className={s.error}>Choose the date received and an inquiry source.</p>}
            </>
          )}
          {step === "progress" && progressEditor}
          {step === "follow" && (
            <>
              {teamError && (
                <>
                  <p role="alert">Couldn’t load the team. Check your assignment before saving.</p>
                  <Button tone="secondary" onClick={() => setRefresh((n) => n + 1)}>
                    Reload team
                  </Button>
                </>
              )}
              {!assigned && (
                <p role="alert" className={s.error}>
                  Choose an active rep for each assignment.
                </p>
              )}
              <FollowUpForm
                layout={layout}
                confirmed={confirmed}
                value={draft}
                onChange={(next) => {
                  setDraft(next);
                  if (
                    next.contacts !== draft.contacts &&
                    (next.contacts.length !== draft.contacts.length ||
                      next.contacts.some((c, i) => {
                        const old = draft.contacts[i];
                        return c.key !== old.key || c.phone !== old.phone || c.full_name !== old.full_name;
                      }))
                  ) {
                    go("review");
                    setError({
                      message: "Contact added.",
                      action: "Continue to check all numbers again.",
                    });
                  }
                }}
                staff={staff}
                team={team}
              />
            </>
          )}
        </fieldset>
      </form>
      {removingOption && draft.quotes && (
        // Dismissing the sheet can put Done or a different option under the same finger.
        <div
          style={{ display: "contents" }}
          onClick={(event) => {
            // Only a button or the backdrop closes this sheet. A label tap
            // can forward a second click at the same spot to its radio.
            const target = event.target;
            if (target instanceof Element && (target.matches("dialog") || target.closest("button")))
              guardQuoteTap(event);
          }}
        >
          <RemoveOptionSheet
            book={draft.quotes}
            optionId={removingOption}
            onCancel={() => setRemovingOption(undefined)}
            onConfirm={(replacement) => {
              focusOffer.current = true;
              setDraft((current) => removeIntakeOption(current, removingOption, replacement));
              setRemovingOption(undefined);
            }}
          />
        </div>
      )}
      {conflict && <EventReview value={draft} team={team} />}
      <BottomSheet
        open={discard}
        title="Discard this event?"
        pending={photos.discarding}
        onDismiss={() => setDiscard(false)}
      >
        {photos.present.length > 0 && <p>Your form photos will also be discarded.</p>}
        {photos.discardError && (
          <p role="alert">Couldn’t confirm deletion. Check your connection and retry.</p>
        )}
        <p>Your entries haven’t been saved.</p>
        <Button tone="secondary" disabled={photos.discarding} onClick={() => setDiscard(false)}>
          Keep editing
        </Button>
        <Button
          tone="danger"
          pending={photos.discarding}
          onClick={async () => {
            if (!photos.present.length || ((await photos.discard()) && active.current)) onCancel();
          }}
        >
          Discard event
        </Button>
      </BottomSheet>
    </MobileLayout>
  );
  return (
    <DraftOriginals photos={photos} side={original} onView={setOriginal}>
      {form}
    </DraftOriginals>
  );
}
