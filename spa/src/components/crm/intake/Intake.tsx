import React, { useEffect, useRef, useState } from "react";
import type { NextRouter } from "next/router";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CrmInputError,
  type CreateEvent,
} from "../../../utils/lib/crm/contracts";
import {
  budgetPaise,
  mobile,
  newIntake,
  toCreateEvent,
  validGuests,
  type IntakeDraft,
} from "../../../utils/lib/crm/intake";
import {
  findPeopleByPhone,
  listActiveStaff,
  getCurrentStaff,
} from "../../../utils/lib/crm/reads";
import {
  Button,
  BottomSheet,
  Header,
  MobileLayout,
  StepProgress,
  FormHint,
  TextAction,
  TextField,
  TextAreaField,
} from "../ui";
import { IntakeCamera, PhotoStatus } from "../photos/IntakeCamera";
import { usePhotos } from "../photos/usePhotos";
import { ContactEditor } from "./ContactEditor";
import { FunctionEditor } from "./FunctionEditor";
import { FollowUpForm, type Staff } from "./FollowUpForm";
import { EventReview, type Section } from "./Review";
import { submitEvent } from "./save";
import s from "./intake.module.css";

const steps = ["contact", "function", "budget", "review", "follow"] as const;
type Step = (typeof steps)[number];
const titles = {
  contact: "Primary contact",
  function: "Add function",
  budget: "Event budget",
  review: "Review the event",
  follow: "Plan follow-up",
};
const nextLabels = {
  contact: "Next",
  function: "Next",
  budget: "Review",
  review: "Continue",
  follow: "Save event",
};

type Submission =
  | { kind: "editing" }
  | { kind: "uncertain"; command: CreateEvent }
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
function budgetError(value: string) {
  try {
    budgetPaise(value);
  } catch {
    return "Enter rupees with up to two decimal places, without commas.";
  }
}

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
  const [draft, setDraft] = useState(() => newIntake(new Date(), staff.id));
  const photos = usePhotos({ staff, client, recheck });
  const cameraBack = useRef<() => void>(null);
  const [camera, setCamera] = useState<"initial" | "review" | null>(
    scan ? "initial" : null,
  );
  const [step, setStep] = useState<Step>("contact");
  const [beforeEdit, setBeforeEdit] = useState<IntakeDraft>();
  const [team, setTeam] = useState<Staff[]>([staff]);
  const [teamError, setTeamError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const [match, setMatch] = useState<string>();
  const [confirmed, setConfirmed] = useState<string>();
  const [submission, setSubmission] = useState<Submission>({ kind: "editing" });
  const retry =
    submission.kind === "uncertain" ? submission.command : undefined;
  const conflict = submission.kind === "conflict" ? submission.id : undefined;
  const saved = submission.kind === "saved" ? submission.id : undefined;
  // The footer under the rep's finger changes from Continue to Save.
  const [saveReady, setSaveReady] = useState(false);
  useEffect(() => {
    if (camera || step !== "follow") {
      setSaveReady(false);
      return;
    }
    const timer = setTimeout(() => setSaveReady(true), 400);
    return () => clearTimeout(timer);
  }, [step, camera]);
  const busy = useRef(false);
  const active = useRef(true);
  const title = useRef<HTMLHeadingElement>(null);
  const layout = useRef<HTMLDivElement>(null);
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
    title.current?.focus({ preventScroll: true });
    if (layout.current) layout.current.scrollTop = 0;
  }, [step, camera]);

  const index = steps.indexOf(step);
  let action = beforeEdit ? "Done" : nextLabels[step];
  if (retry) action = "Retry save";
  if (saved) action = "Open Events";
  if (pending) action = step === "follow" ? "Saving…" : "Checking…";
  const primary = draft.contacts.find((c) => c.is_primary)!;
  const fn = draft.functions[0];
  const locked = pending || photos.discarding || submission.kind !== "editing";
  const assigned = [
    draft.owner_staff_id,
    ...draft.follow_ups.map((f) => f.assignee_staff_id),
  ].every((id) => team.some((rep) => rep.id === id));
  const valid = {
    contact: !!(
      primary.full_name.trim() &&
      mobile(primary.phone) &&
      draft.received_on
    ),
    function: !!fn.name.trim() && validGuests(fn.guest_count),
    budget: !budgetError(draft.budget),
    review: true,
    follow:
      !!saved ||
      !!retry ||
      (saveReady &&
        (!photos.present.length || !!photos.selection) &&
        assigned &&
        draft.follow_ups.length > 0 &&
        draft.follow_ups.every((f) => f.due_date && f.due_time)),
  };

  function go(next: Step) {
    if (next === "follow") setSaveReady(false);
    setStep(next);
    setError("");
  }
  function edit(section: Section) {
    setBeforeEdit(draft);
    go(section);
  }
  function back() {
    if (locked) return;
    if (camera) {
      cameraBack.current?.();
      return;
    }
    if (beforeEdit) {
      setDraft(beforeEdit);
      setBeforeEdit(undefined);
      go("review");
    } else if (index === 0) setDiscard(true);
    else go(steps[index - 1]);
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
      back();
      return false;
    });
    return () => {
      window.removeEventListener("beforeunload", warn);
      router.beforePopState(() => true);
    };
  });

  async function advance(acknowledged?: string) {
    if (busy.current || !valid[step] || conflict) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      if (saved) return await onSaved(saved);
      if (!retry && (step === "contact" || step === "follow")) {
        const phone = mobile(primary.phone)!;
        const identity = JSON.stringify([
          primary.key,
          primary.full_name.trim(),
          phone,
        ]);
        if (identity !== acknowledged && identity !== confirmed) {
          const people = await findPeopleByPhone(client, phone);
          if (!active.current) return;
          // Revoked staff can receive an empty result under row-level security.
          if (
            !people.length &&
            (await getCurrentStaff(client))?.id !== staff.id
          ) {
            if (active.current) {
              setError("Check your staff access before continuing.");
              recheck();
            }
            return;
          }
          if (!active.current) return;
          if (people.length) {
            setMatch(identity);
            return;
          }
        }
      }
      if (step !== "follow") {
        go(beforeEdit ? "review" : steps[index + 1]);
        setBeforeEdit(undefined);
        return;
      }
      const command = retry ?? {
        ...toCreateEvent(draft),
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
          setError(
            "The photo draft is no longer available. Check the uploads before saving again.",
          );
          break;
        case "invalid":
          setSubmission({ kind: "editing" });
          setRefresh((n) => n + 1);
          setError(
            "Check the event details, owner and follow-up assignments, then try again.",
          );
          break;
        case "uncertain":
          setError(
            "Couldn’t confirm the save. Retry to check this same event.",
          );
      }
    } catch (cause) {
      if (cause instanceof CrmInputError) {
        setError(
          "Check the contact, function and reminder details before saving.",
        );
        return;
      }
      setError(
        step === "contact"
          ? "Couldn’t check this number. Check your connection and try again."
          : "Couldn’t confirm the save. Check your connection and try again.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (camera) {
    return (
      <IntakeCamera
        backRef={cameraBack}
        draft={photos}
        onManual={() => setCamera(null)}
        onExit={() => (camera === "initial" ? onCancel() : setCamera(null))}
      />
    );
  }

  return (
    <MobileLayout
      ref={layout}
      header={
        <Header
          title={titles[step]}
          titleRef={title}
          onBack={locked ? undefined : back}
        />
      }
      bottom={
        <div className={s.stack}>
          {conflict ? (
            <>
              <p className={s.notice} role="alert">
                An earlier version was saved. Your latest changes are still here
                and haven’t been applied.
              </p>
              <Button
                onClick={() => {
                  if (
                    window.confirm(
                      "Leave your unsaved changes and open the saved version?",
                    )
                  )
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
                  {saved ? "Event saved. Open Events to view it." : error}
                </p>
              )}
              <Button
                type="submit"
                form="intake"
                disabled={!valid[step]}
                pending={pending}
              >
                {action}
              </Button>
            </>
          )}
        </div>
      }
    >
      {step !== "follow" && <StepProgress current={index + 1} total={4} />}
      <form
        id="intake"
        onSubmit={(e) => {
          e.preventDefault();
          void advance();
        }}
      >
        <fieldset disabled={locked} className={s.stack}>
          <PhotoStatus draft={photos} onReview={() => setCamera("review")} />
          {step === "contact" && !photos.present.length && (
            <TextAction onClick={() => setCamera("review")}>
              Scan a paper form
            </TextAction>
          )}
          {step === "contact" && (
            <ContactEditor value={draft} onChange={setDraft} />
          )}
          {step === "function" && (
            <FunctionEditor
              value={fn}
              onChange={(next) =>
                setDraft({
                  ...draft,
                  functions: [next, ...draft.functions.slice(1)],
                })
              }
            />
          )}
          {step === "budget" && (
            <>
              <FormHint>
                Leave the budget blank if you haven’t discussed pricing yet.
              </FormHint>
              <TextField
                label="Customer budget (₹)"
                placeholder="Unknown"
                inputMode="decimal"
                error={budgetError(draft.budget)}
                value={draft.budget}
                onChange={(e) => setDraft({ ...draft, budget: e.target.value })}
              />
              <TextAreaField
                label="Event notes · Optional"
                rows={3}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </>
          )}
          {step === "review" && <EventReview value={draft} onEdit={edit} />}
          {step === "follow" && (
            <>
              {teamError && (
                <>
                  <p role="alert">
                    Couldn’t load the team. Check your assignment before saving.
                  </p>
                  <Button
                    tone="secondary"
                    onClick={() => setRefresh((n) => n + 1)}
                  >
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
                value={draft}
                onChange={setDraft}
                staff={staff}
                team={team}
              />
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
        {photos.present.length > 0 && (
          <p>Your uploaded photos will also be discarded.</p>
        )}
        {photos.discardError && (
          <p role="alert">
            Couldn’t confirm deletion. Check your connection and retry.
          </p>
        )}
        <p>Your entries haven’t been saved.</p>
        <Button
          tone="secondary"
          disabled={photos.discarding}
          onClick={() => setDiscard(false)}
        >
          Keep editing
        </Button>
        <Button
          tone="danger"
          pending={photos.discarding}
          onClick={async () => {
            if (
              !photos.present.length ||
              ((await photos.discard()) && active.current)
            )
              onCancel();
          }}
        >
          Discard event
        </Button>
      </BottomSheet>
      <BottomSheet
        open={!!match}
        title="Check this mobile number"
        onDismiss={() => setMatch(undefined)}
      >
        <p>
          {mobile(primary.phone)} is already on file. Only continue if{" "}
          {primary.full_name} is a different person sharing this number.
        </p>
        <Button
          onClick={() => {
            setMatch(undefined);
            go("contact");
          }}
        >
          Check contact
        </Button>
        <Button
          tone="secondary"
          onClick={() => {
            setConfirmed(match);
            setMatch(undefined);
            void advance(match);
          }}
        >
          Create a separate person
        </Button>
      </BottomSheet>
    </MobileLayout>
  );
}
