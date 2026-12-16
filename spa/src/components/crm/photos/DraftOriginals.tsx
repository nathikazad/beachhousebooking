import React, { createContext, useContext } from "react";
import type { Side } from "../../../utils/lib/crm/photos";
import { BottomSheet, Button, TextAction } from "../ui";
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
  photos: PhotoDraft;
  side?: Side;
  onView: (side?: Side) => void;
}) {
  const first = photos.present[0];
  const other = side === "front" ? "back" : "front";
  const page = side && photos.pages[side];
  return (
    <ViewPhotos.Provider
      value={
        first && (
          <TextAction onClick={() => onView(first)}>
            {photos.present.length === 2 ? "View both photos" : "View original"}
          </TextAction>
        )
      }
    >
      {children}
      <BottomSheet
        open={!!page}
        title={side ? label[side] + " of form" : "Original photos"}
        onDismiss={() => onView()}
      >
        {page && side && (
          <div className={s.frame}>
            <Photo image={page.image} alt={label[side] + " of form"} />
          </div>
        )}
        {photos.pages[other] && (
          <Button tone="secondary" onClick={() => onView(other)}>
            View {other} page
          </Button>
        )}
      </BottomSheet>
    </ViewPhotos.Provider>
  );
}
