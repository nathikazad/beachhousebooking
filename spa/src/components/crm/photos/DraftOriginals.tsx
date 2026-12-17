import React, { createContext, useContext } from "react";
import type { Side } from "../../../utils/lib/crm/photos";
import { BottomSheet, TextAction } from "../ui";
import { Photo, label } from "./Photo";
import type { PhotoDraft } from "./usePhotos";
import s from "./photos.module.css";

// Portalled editors get only the action. Intake retains the private blobs.
const ViewPhotos = createContext<React.ReactNode>(null);
export function ViewOriginals() {
  return <>{useContext(ViewPhotos)}</>;
}

export function DraftOriginals({
  children,
  photos,
  side,
  onView,
}: {
  children: React.ReactNode;
  photos: Pick<PhotoDraft, "present" | "pages">;
  side?: Side;
  onView: (side?: Side) => void;
}) {
  // An offline upload can still be compared. A rejected retake must never
  // quietly show the previous image while staff decide what to keep.
  const available = photos.present.filter((key) => photos.pages[key]?.state !== "invalid");
  const first = available[0];
  const other = side === "front" ? "back" : "front";
  const page = side && photos.pages[side];
  return (
    <ViewPhotos.Provider
      value={
        first && (
          <TextAction
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onView(first);
            }}
          >
            {available.length === 2 ? "View both photos" : "View original"}
          </TextAction>
        )
      }
    >
      {children}
      <BottomSheet
        open={!!page}
        title={side ? label[side] + " of form" : "Original photos"}
        onDismiss={() => onView()}
        headerAction={
          available.includes(other) && (
            <TextAction
              className={s.pageSwitch}
              onClick={(event) => {
                // A late rejection removes the switch once we leave that page.
                if (page?.state === "invalid")
                  event.currentTarget.closest("dialog")?.querySelector("h2")?.focus();
                onView(other);
              }}
            >
              View {other} page
            </TextAction>
          )
        }
      >
        {page && side && (
          <div className={s.frame + " " + s.original}>
            {page.state === "invalid" ? (
              <p className={s.fallback} role="alert">
                {page.message} This photo won’t be attached.
              </p>
            ) : (
              <Photo image={page.image} alt={label[side] + " of form"} />
            )}
          </div>
        )}
      </BottomSheet>
    </ViewPhotos.Provider>
  );
}
