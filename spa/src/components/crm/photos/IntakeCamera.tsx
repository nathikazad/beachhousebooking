import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Side } from "../../../utils/lib/crm/photos";
import { BottomSheet, Button, Header, MobileLayout, TextAction } from "../ui";
import { Photo, label } from "./Photo";
import { Camera } from "./Camera";
import type { PhotoDraft } from "./usePhotos";
import s from "./photos.module.css";

export function PhotoStatus({ draft, onReview }: { draft: PhotoDraft; onReview?: () => void }) {
  if (!draft.present.length) return null;
  return (
    <div className={s.row}>
      <p role="status" className={s.muted}>
        {draft.present
          .map((side) => {
            const state = draft.pages[side]?.state;
            return (
              label[side] +
              (state === "ready" ? " uploaded" : state === "failed" ? " needs retry" : " uploading…")
            );
          })
          .join(" · ")}
      </p>
      {onReview && <TextAction onClick={onReview}>Review photos</TextAction>}
    </div>
  );
}

type Props = {
  backRef?: React.Ref<() => void>;
  draft: PhotoDraft;
  onManual: () => void;
  onExit: () => void;
  scan?: { read: () => void; pending: boolean; failure: string; cancel: () => void; view?: () => void };
};
export function IntakeCamera({ backRef, draft, onManual, onExit, scan }: Props) {
  const [side, setSide] = useState<Side>(
    draft.present.find((p) => draft.pages[p]?.state === "failed") ?? draft.present[0] ?? "front",
  );
  const [retake, setRetake] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const page = draft.pages[side];
  const other = side === "front" ? "back" : "front";
  const review = !!page && !retake;
  const title = useRef<HTMLHeadingElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    if (screen.current) screen.current.scrollTop = 0;
  }, [side, review]);

  function back() {
    if (scan?.pending) return scan.cancel();
    if (confirm) {
      if (!draft.discarding) setConfirm(false);
    } else if (retake) setRetake(false);
    else if (draft.present.length) onManual();
    else onExit();
  }

  useImperativeHandle(backRef, () => back);

  const switchPage = (
    <Button
      tone="secondary"
      onClick={() => {
        setSide(other);
        setRetake(false);
      }}
    >
      {draft.pages[other] ? "View" : "Add"} {other} page
    </Button>
  );
  return (
    <MobileLayout
      ref={screen}
      header={
        <Header
          titleRef={title}
          title={review ? "Check photo" : "Scan a paper form"}
          onBack={back}
          actions={
            draft.present.length && !scan?.pending ? (
              <TextAction danger onClick={() => setConfirm(true)}>
                Discard
              </TextAction>
            ) : undefined
          }
        />
      }
      bottom={
        review && scan && draft.ready.length === 2 && draft.selection ? (
          scan.view && !scan.pending && !scan.failure ? (
            <Button onClick={scan.view}>View reading</Button>
          ) : (
            <Button pending={scan.pending} onClick={scan.read}>
              {scan.pending ? "Reading both pages…" : scan.failure ? "Retry reading" : "Read both pages"}
            </Button>
          )
        ) : (
          review && (
            <Button onClick={onManual}>
              {draft.selection && draft.ready.length === 2 ? "Continue to details" : "Enter details instead"}
            </Button>
          )
        )
      }
    >
      <div className={s.row}>
        <h2>
          {label[side]}
          {review ? " · Photo " + (side === "front" ? 1 : 2) + " of 2" : " of form"}
        </h2>
        {scan?.pending ? (
          <TextAction onClick={scan.cancel}>Cancel reading</TextAction>
        ) : review ? (
          <TextAction onClick={() => setRetake(true)}>Retake</TextAction>
        ) : (
          <TextAction onClick={onManual}>Enter details instead</TextAction>
        )}
      </div>
      {review ? (
        <>
          <div className={s.frame}>
            <Photo image={page.image} alt={label[side] + " of form"} />
          </div>
          {!scan?.pending && switchPage}
          {scan?.pending && <p role="status">Reading the handwriting and checkboxes…</p>}
          {scan && !scan.pending && draft.selection && draft.ready.length === 2 && (
            <>
              {scan.failure && (
                <p className={s.error} role="alert">
                  {scan.failure} Both photos are still here.
                </p>
              )}
              <div className={s.row}>
                {scan.view &&
                  (scan.failure ? (
                    <TextAction onClick={scan.view}>View reading</TextAction>
                  ) : (
                    <TextAction onClick={scan.read}>Read both pages</TextAction>
                  ))}
                <TextAction onClick={onManual}>
                  {scan.view ? "Return to details" : "Enter details instead"}
                </TextAction>
              </div>
            </>
          )}
          {page.state === "failed" && (
            <>
              <p className={s.error} role="alert">
                {page.message}
              </p>
              <Button tone="secondary" onClick={() => draft.retry(side)}>
                Retry upload
              </Button>
              {page.previous && (
                <TextAction onClick={() => draft.choose(side, page.previous!)}>Use previous photo</TextAction>
              )}
            </>
          )}
          <PhotoStatus draft={draft} />
          <p className={s.muted}>
            {draft.present.length === 2 ? "Both photos stay" : "This photo stays"} with the event when you
            save. Check the handwriting as you enter details.
          </p>
        </>
      ) : (
        <>
          <Camera
            key={side}
            onPhoto={(image) => {
              const error = draft.choose(side, image);
              if (!error) setRetake(false);
              return error;
            }}
          />
          {retake && <TextAction onClick={() => setRetake(false)}>Cancel retake</TextAction>}
          {draft.pages[other] && switchPage}
        </>
      )}
      <BottomSheet
        open={confirm}
        title="Discard photos?"
        pending={draft.discarding}
        onDismiss={() => setConfirm(false)}
      >
        <p>Details you entered by hand will stay.</p>
        {draft.ready.length === 1 && draft.present.some((p) => draft.pages[p]?.state === "failed") && (
          <Button
            tone="secondary"
            disabled={draft.discarding}
            onClick={async () => {
              if (await draft.discard(draft.ready[0])) onManual();
            }}
          >
            Keep {draft.ready[0]} only
          </Button>
        )}
        {draft.discardError && (
          <p className={s.error} role="alert">
            Couldn’t confirm deletion. Check your connection and retry.
          </p>
        )}
        <Button
          tone="danger"
          pending={draft.discarding}
          onClick={async () => {
            if (await draft.discard()) onManual();
          }}
        >
          Discard photos
        </Button>
        <Button tone="secondary" disabled={draft.discarding} onClick={() => setConfirm(false)}>
          Keep photos
        </Button>
      </BottomSheet>
    </MobileLayout>
  );
}
