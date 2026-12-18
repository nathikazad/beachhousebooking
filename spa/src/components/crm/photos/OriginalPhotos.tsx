import React, { useEffect, useState } from "react";
import type { SavedForm, Side } from "../../../utils/lib/crm/photos";
import { BottomSheet, ReviewSection, TextAction } from "../ui";
import { label, Photo } from "./Photo";
import { requestPhotos, type PhotoSession } from "./requests";
import s from "./photos.module.css";
import { Skelly } from "use-skelly/react";

type Props = { eventId: string; revision: number; session: PhotoSession };

function RemotePhoto({
  session,
  draft,
  side,
  thumb = false,
}: {
  session: PhotoSession;
  draft: string;
  side: Side;
  thumb?: boolean;
}) {
  const [image, setImage] = useState<Blob>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const {
    client,
    staff: { auth_user_id },
    recheck,
  } = session;
  useEffect(() => {
    let active = true;
    setFailed(false);
    setImage(undefined);
    requestPhotos({ client, staff: { auth_user_id }, recheck }, { draft, side, thumb: thumb ? "1" : "0" })
      .then((r) => r.blob())
      .then((blob) => {
        if (active) setImage(blob);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [client, auth_user_id, recheck, draft, side, thumb, attempt]);
  if (image) return <Photo image={image} alt={thumb ? "" : label[side] + " of form"} />;
  if (thumb) return null;
  if (failed)
    return (
      <div className={s.fallback} role="alert">
        Couldn’t open this photo.
        <TextAction
          onClick={(event) => {
            // Retry disappears while loading. Keep keyboard focus in the sheet.
            event.currentTarget.closest("dialog")?.querySelector("h2")?.focus();
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </TextAction>
      </div>
    );
  return <p role="status">Opening photo…</p>;
}

function FormPhotos({ form, session, index }: { form: SavedForm; session: PhotoSession; index?: number }) {
  const [side, setSide] = useState<Side>();
  const both = form.sides.length === 2;
  const other = side === "front" ? "back" : "front";
  function openPage(trigger: HTMLButtonElement, page: Side) {
    // Some touch browsers don't focus the tapped button for the sheet to restore.
    trigger.focus({ preventScroll: true });
    setSide(page);
  }
  return (
    <ReviewSection
      title={"Original photos" + (index ? " · Form " + index : "")}
      action={
        both && <TextAction onClick={(e) => openPage(e.currentTarget, "front")}>View both</TextAction>
      }
    >
      <div className={s.cards}>
        {form.sides.map((page) => (
          <button type="button" key={page} onClick={(e) => openPage(e.currentTarget, page)}>
            <RemotePhoto session={session} draft={form.draft_id} side={page} thumb />
            <span>
              {label[page]}
              <small>Page {page === "front" ? 1 : 2}</small>
            </span>
          </button>
        ))}
      </div>
      <BottomSheet
        open={!!side}
        title={side ? label[side] + " of form" : "Original photos"}
        onDismiss={() => setSide(undefined)}
        headerAction={
          both && (
            <TextAction className={s.pageSwitch} onClick={() => setSide(other)}>
              View {other} page
            </TextAction>
          )
        }
      >
        {side && (
          <div className={s.frame + " " + s.original}>
            <RemotePhoto key={side} session={session} draft={form.draft_id} side={side} />
          </div>
        )}
      </BottomSheet>
    </ReviewSection>
  );
}

export function OriginalPhotos(props: Props) {
  return <EventForms key={props.session.staff.auth_user_id + props.eventId} {...props} />;
}

// A matched inquiry advances the event revision. Refresh only the list of
// forms and keep unchanged previews and the open viewer mounted.
function EventForms({ eventId, revision, session }: Props) {
  const {
    client,
    staff: { auth_user_id },
    recheck,
  } = session;
  const [forms, setForms] = useState<SavedForm[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    requestPhotos({ client, staff: { auth_user_id }, recheck }, { event: eventId })
      .then((r) => r.json())
      .then((rows) => {
        if (active) setForms(rows);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [client, auth_user_id, recheck, eventId, revision, attempt]);
  if (failed)
    return (
      <div role="alert">
        Couldn’t load original photos. <TextAction onClick={() => setAttempt((n) => n + 1)}>Retry</TextAction>
      </div>
    );
  if (!forms) return <Skelly preset="generic" rows={1} />;
  return (
    <>
      {forms.map((form, i) => (
        <FormPhotos
          key={form.draft_id}
          form={form}
          index={forms.length > 1 ? forms.length - i : undefined}
          session={session}
        />
      ))}
    </>
  );
}
