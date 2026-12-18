import { dismissDropdown } from "../ui/Dropdown";
import { dismissContactScreen } from "../contacts/controls";
import React, { useEffect, useRef, useState } from "react";
import type { NextRouter } from "next/router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CrmInputError } from "../../../utils/lib/crm/contracts";
import {
  inquiryDetails,
  newIntake,
  toInquiryCommand,
  type InquiryCommand,
  type IntakeDraft,
} from "../../../utils/lib/crm/intake";
import { dismissQuoteDialog } from "../quotes/QuoteDetails";
import {
  Button,
  BottomSheet,
  Header,
  MobileLayout,
  StepProgress,
  FormHint,
  TextAction,
  rememberRoute,
} from "../ui";
import { ModalVisibility } from "../ui/feedback";
import { PricingFields } from "../pricing/PricingFields";
import { budgetError } from "../../../utils/lib/crm/pricing";
import { validSource } from "../../../utils/lib/crm/inquirySource";
import { validContact } from "../../../utils/lib/crm/contactDraft";
import { ScanCamera } from "../photos/ScanCamera";
import { sameSelection, type ScanDraftV2 } from "../../../utils/lib/crm/scan";
import { startScannedIntake, paperQuote } from "../../../utils/lib/crm/scanIntake";
import type { PhotoSelection, Side } from "../../../utils/lib/crm/photos";
import { PaperChecks, visibleChecks } from "./PaperChecks";
import { PaperReferences } from "./PaperReferences";
import { scanChecks } from "./scanChecks";
import { PhotoStatus } from "../photos/IntakeCamera";
import { DraftOriginals, ViewOriginals } from "../photos/DraftOriginals";
import { usePhotos } from "../photos/usePhotos";
import { ContactEditor, InquiryFields } from "./ContactEditor";
import { DraftFunctions, dismissFunctionDialog } from "../functions";
import type { Staff } from "../follow-ups/model";
import { REPEAT_TAP_MS, useRepeatGuard } from "./useRepeatGuard";
import { EventReview, type Section } from "./Review";
import { MatchReview } from "../match/MatchReview";
import type { Matches, MatchDecision } from "../../../utils/lib/crm/matching";
import { submitEvent, lookupMatches } from "./save";
import s from "./intake.module.css";

type Step = "function" | "review" | Section;
const steps: readonly Step[] = ["contact", "function", "budget", "review"];
const titles = {
  inquiry: "Inquiry details",
  contact: "Primary contact",
  function: "Functions",
  budget: "Budget and quote",
  review: "Review the event",
};
const nextLabels = {
  inquiry: "Done",
  contact: "Next",
  function: "Next",
  budget: "Review",
  review: "Save event",
};

type Submission =
  | { kind: "editing" }
  | { kind: "uncertain"; command: InquiryCommand }
  | { kind: "conflict"; id: string }
  | { kind: "saved"; id: string; prompt: boolean };

type Props = {
  scan?: boolean;
  router?: Pick<NextRouter, "beforePopState" | "asPath">;
  staff: Staff;
  client: SupabaseClient;
  recheck: () => void;
  onSaved: (id: string, prompt: boolean) => Promise<void>;
  onCancel: () => void;
  onOpen: (id: string) => void;
};
export function Intake({
  scan = false,
  staff,
  client,
  recheck,
  router,
  onSaved,
  onCancel,
  onOpen,
}: Props) {
  const visible = React.useContext(ModalVisibility);
  const [draft, setDraft] = useState(() => newIntake(new Date(), staff.id));
  const photos = usePhotos({ staff, client, recheck });
  const initial = useRef(draft);
  const [reading, setReading] = useState<ScanDraftV2>();
  const [source, setSource] = useState<{
    reading: ScanDraftV2;
    suggestion: ReturnType<typeof paperQuote>;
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
  const [beforeEdit, setBeforeEdit] = useState<{ draft: IntakeDraft; openQuote?: boolean }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | { message: string; action: string }>("");
  const [discard, setDiscard] = useState(false);
  const [review, setReview] = useState<Matches>();
  const [correction, setCorrection] = useState<string>();
  const phone = useRef<HTMLInputElement>(null);
  const [submission, setSubmission] = useState<Submission>({ kind: "editing" });
  const retry = submission.kind === "uncertain" ? submission.command : undefined;
  const conflict = submission.kind === "conflict" ? submission.id : undefined;
  const saved = submission.kind === "saved" ? submission.id : undefined;
  // The footer under the rep's finger changes from Review to Save.
  const [saveReady, setSaveReady] = useState(false);
  useEffect(() => {
    if (camera || step !== "review" || review) {
      setSaveReady(false);
      return;
    }
    const timer = setTimeout(() => setSaveReady(true), REPEAT_TAP_MS);
    return () => clearTimeout(timer);
  }, [step, camera, review]);
  const busy = useRef(false);
  const active = useRef(true);
  const title = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<Section>();
  const inquiry = useRef<HTMLButtonElement>(null);
  const [reviewActions] = useState(() => ({
    contact: React.createRef<HTMLButtonElement>(),
    inquiry: React.createRef<HTMLButtonElement>(),
    budget: React.createRef<HTMLButtonElement>(),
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
  const requiresExplicitSave = step === "review";
  const progress = !source && !beforeEdit && step !== "review" && (
    <StepProgress current={index + 1} total={steps.length} />
  );
  let action = beforeEdit ? "Done" : nextLabels[step];
  if (retry) action = "Retry save";
  if (saved) action = "Open event";
  if (pending) action = "Saving…";
  const hasFunctions = draft.functions.length > 0 && draft.functions.every((f) => f.name.trim());
  const contactsValid =
    draft.contacts.every(validContact) && draft.contacts.filter((c) => c.is_primary).length === 1;
  const inquiryValid = !!(draft.received_on && validSource(draft));
  function updateFunctions(functions: IntakeDraft["functions"]) {
    setDraft((current) => ({ ...current, functions }));
  }
  const editing = draft.contacts.find((c) => c.key === correction);
  const locked = pending || photos.discarding || submission.kind !== "editing";
  const validBudget = !budgetError(draft);
  const complete =
    allChecked &&
    hasFunctions &&
    contactsValid &&
    inquiryValid &&
    validBudget;
  const valid = {
    contact: contactsValid && (!!beforeEdit || inquiryValid),
    inquiry: inquiryValid,
    function: hasFunctions,
    budget: validBudget,
    review:
      !!saved ||
      !!retry ||
      (complete && saveReady && (!photos.present.length || !!photos.selection)),
  };

  function go(next: Step) {
    if (next === "review" && step !== "review") setSaveReady(false);
    setReview(undefined);
    setCorrection(undefined);
    setStep(next);
    setError("");
  }
  function edit(target: Section | "quote") {
    const section = target === "quote" ? "budget" : target;
    returnTo.current = section;
    setBeforeEdit({ draft, openQuote: target === "quote" });
    go(section);
  }
  function reviewPhotos() {
    // The amount shortcut opens Quote details only on entry from Review.
    // Returning from the camera remounts the budget form.
    if (beforeEdit?.openQuote) setBeforeEdit({ draft: beforeEdit.draft });
    setCamera("review");
  }
  function back() {
    if (locked || busy.current) return;
    if (camera) return cameraBack.current?.();
    if (review) return go("review");
    if (beforeEdit) {
      setDraft(beforeEdit.draft);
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
    const restoreRoute = rememberRoute();
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      restoreRoute();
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

  async function advance(decision?: MatchDecision) {
    if (busy.current || (!decision && !valid[step]) || conflict) return;
    busy.current = true;
    setPending(true);
    setError("");
    let checking = false;
    try {
      if (submission.kind === "saved") return await onSaved(submission.id, submission.prompt);
      if (step === "review" && !retry && !decision) {
        checking = true;
        const matches = await lookupMatches(client, staff, draft.contacts);
        if (!active.current) return;
        if (!matches) {
          setError("Check your staff access before continuing.");
          recheck();
          return;
        }
        checking = false;
        if (matches.people.length) {
          setReview(matches);
          return;
        }
      }
      if (step !== "review") {
        go(beforeEdit || index < 0 ? "review" : steps[index + 1]);
        setBeforeEdit(undefined);
        return;
      }
      const command = retry ?? {
        ...toInquiryCommand(draft, decision),
        photos: photos.selection,
      };
      // The response can be lost after commit. Never re-check our own newly
      // created phone or change the command while the outcome is uncertain.
      setReview(undefined);
      setSubmission({ kind: "uncertain", command });
      const outcome = await submitEvent(client, staff, command);
      if (!active.current) return;
      switch (outcome.kind) {
        case "saved": {
          const prompt = !outcome.result.replayed && command.match?.event.kind !== "update";
          setSubmission({ kind: "saved", id: outcome.result.event_id, prompt });
          await onSaved(outcome.result.event_id, prompt);
          break;
        }
        case "changed":
          setSubmission({ kind: "conflict", id: outcome.id });
          break;
        case "denied":
          setError("Check your staff access and try again.");
          recheck();
          break;
        case "too_large":
          setSubmission({ kind: "editing" });
          setError("This event is too large. Shorten the details and try again.");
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
            action: "Select Save event to check again.",
          });
          break;
        case "invalid":
          setSubmission({ kind: "editing" });
          setError("Check the event details, then try again.");
          break;
        case "uncertain":
          setError("Couldn’t confirm the save. Retry to check this same event.");
      }
    } catch (cause) {
      if (cause instanceof CrmInputError) {
        setError("Check the contact and function details before saving.");
        return;
      }
      setError(
        checking
          ? {
              message: "Couldn’t check these numbers. Your draft is still here.",
              action: "Select Save event to try again.",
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
                  suggestion: paperQuote(next),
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
          setBeforeEdit({ draft });
          go("contact");
          setCorrection(key);
        }}
        onContinue={(decision) => void advance(decision)}
      />
    );

  const alertText =
    typeof error === "string" ? error : `${error.message} ${error.action}`;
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
                  {saved ? "Event saved. Open the event to view it." : alertText}
                </p>
              )}
              <Button
                type={requiresExplicitSave ? "button" : "submit"}
                form="intake"
                disabled={!valid[step]}
                pending={pending}
                onClick={(e) => {
                  // Enter in a picker can activate a form's default submit button.
                  // Require explicit Save activation and keep native validation.
                  if (requiresExplicitSave && e.currentTarget.form?.reportValidity()) void advance();
                }}
              >
                {action}
              </Button>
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
          <PhotoStatus draft={photos} onReview={reviewPhotos} />
          <ViewOriginals />
          {step === "contact" && !beforeEdit && !photos.present.length && (
            <TextAction onClick={reviewPhotos}>Scan a paper form</TextAction>
          )}
          {step === "review" && source && !photos.present.length && (
            <TextAction onClick={reviewPhotos}>Add photos</TextAction>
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
                openQuote={beforeEdit?.openQuote}
                suggestion={imported?.suggestion}
                value={draft}
                onChange={(next) => setDraft({ ...draft, ...next })}
                guardTap={guardQuoteTap}
              />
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
                actions={reviewActions}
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
        </fieldset>
      </form>
      {conflict && <EventReview value={draft} />}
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
