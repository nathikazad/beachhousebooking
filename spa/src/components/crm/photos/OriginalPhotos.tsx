import React, { useEffect, useState } from "react";
import type { SavedForm, Side } from "../../../utils/lib/crm/photos";
import { BottomSheet, Button, ReviewSection, TextAction } from "../ui";
import { label, Photo } from "./Photo";
import { requestPhotos, type PhotoSession } from "./requests";
import s from "./photos.module.css";

type Props = { eventId: string; session: PhotoSession };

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
    requestPhotos(
      { client, staff: { auth_user_id }, recheck },
      { draft, side, thumb: thumb ? "1" : "0" },
    )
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
  if (image)
    return <Photo image={image} alt={thumb ? "" : label[side] + " of form"} />;
  if (thumb) return null;
  if (failed)
    return (
      <div className={s.fallback} role="alert">
        Couldn’t open this photo.
        <TextAction onClick={() => setAttempt((n) => n + 1)}>Retry</TextAction>
      </div>
    );
  return <p role="status">Opening photo…</p>;
}

function FormPhotos({
  form,
  session,
  index,
}: {
  form: SavedForm;
  session: PhotoSession;
  index?: number;
}) {
  const [side, setSide] = useState<Side>();
  const both = form.sides.length === 2;
  const other = side === "front" ? "back" : "front";
  return (
    <ReviewSection
      title={"Original photos" + (index ? " · Form " + index : "")}
      action={
        both && (
          <TextAction onClick={() => setSide("front")}>View both</TextAction>
        )
      }
    >
      <div className={s.cards}>
        {form.sides.map((page) => (
          <button type="button" key={page} onClick={() => setSide(page)}>
            <RemotePhoto
              session={session}
              draft={form.draft_id}
              side={page}
              thumb
            />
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
      >
        {side && (
          <div className={s.frame}>
            <RemotePhoto
              key={side}
              session={session}
              draft={form.draft_id}
              side={side}
            />
          </div>
        )}
        {both && (
          <Button tone="secondary" onClick={() => setSide(other)}>
            View {other} page
          </Button>
        )}
      </BottomSheet>
    </ReviewSection>
  );
}

export function OriginalPhotos({ eventId, session }: Props) {
  return (
    <EventForms
      key={session.staff.auth_user_id + eventId}
      eventId={eventId}
      session={session}
    />
  );
}

function EventForms({ eventId, session }: Props) {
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
    requestPhotos(
      { client, staff: { auth_user_id }, recheck },
      { event: eventId },
    )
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
  }, [client, auth_user_id, recheck, eventId, attempt]);
  if (failed)
    return (
      <div role="alert">
        Couldn’t load original photos.{" "}
        <TextAction onClick={() => setAttempt((n) => n + 1)}>Retry</TextAction>
      </div>
    );
  if (!forms) return <p role="status">Checking for original photos…</p>;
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
