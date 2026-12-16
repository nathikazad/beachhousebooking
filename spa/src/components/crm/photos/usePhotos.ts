import { useRef, useState } from "react";
import {
  imageTypes,
  maxPhotoBytes,
  sides,
  type PhotoSelection,
  type Side,
} from "../../../utils/lib/crm/photos";
import { DraftRejected, PhotoError, requestPhotos, type PhotoSession } from "./requests";

type Page = {
  image: Blob;
  version: number;
  state: "uploading" | "ready" | "failed";
  message?: string;
  previous?: Blob;
};
type Pages = Partial<Record<Side, Page>>;

// Owned by the editing session, so changing steps never tears down uploads.
export function usePhotos(session: PhotoSession) {
  const [pages, setPages] = useState<Pages>({});
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState(false);
  const draft = useRef<Promise<string>>();
  const sequence = useRef(0);
  const phase = useRef<"active" | "rejected" | "discarding" | "restarting">("active");
  const [scanAvailable, setScanAvailable] = useState(false);
  const [draftId, setDraftId] = useState<string>();

  // Camera encoding and requests can finish with callbacks from an older render.
  const latest = useRef<Pages>(pages);
  function update(next: Pages) {
    latest.current = next;
    setPages(next);
  }

  function retiring() {
    return phase.current === "discarding" || phase.current === "restarting";
  }

  function start() {
    if (!draft.current) {
      draft.current = requestPhotos(session, {}, "POST")
        .then(async (response) => {
          const { draft_id, scan_available } = await response.json();
          if (typeof draft_id !== "string") throw Error();
          if (!retiring()) {
            setScanAvailable(scan_available === true);
            setDraftId(draft_id);
          }
          return draft_id;
        })
        .catch((error) => {
          draft.current = undefined;
          throw error;
        });
    }
    return draft.current;
  }

  async function upload(side: Side, page: Page) {
    const current = () => !retiring() && latest.current[side] === page;
    update({ ...latest.current, [side]: page });
    try {
      const id = await start();
      if (!current()) return;
      await requestPhotos(session, { draft: id, side, version: String(page.version) }, "PUT", page.image);
      if (current()) {
        update({
          ...latest.current,
          [side]: { ...page, state: "ready", previous: undefined },
        });
      }
    } catch (error) {
      if (!current()) return;
      if (error instanceof DraftRejected) phase.current = "rejected";
      update({
        ...latest.current,
        [side]: {
          ...page,
          state: "failed",
          message: error instanceof PhotoError ? error.message : "Upload failed. Your photo is still here.",
        },
      });
    }
  }

  function choose(side: Side, image: Blob) {
    if (phase.current === "discarding") return;
    if (!image.size || !imageTypes.includes(image.type)) return "Choose a JPEG, PNG or WebP photo.";
    if (image.size > maxPhotoBytes) return "Choose a photo up to 4 MB or use the camera.";
    const current = latest.current[side];
    const previous = current?.state === "ready" ? current.image : current?.previous;
    const page: Page = {
      image,
      version: ++sequence.current,
      state: "uploading",
      previous: previous === image ? undefined : previous,
    };
    if (phase.current !== "active") {
      update({ ...latest.current, [side]: page });
      if (phase.current === "rejected") restart();
    } else {
      void upload(side, page);
    }
  }

  function retry(side: Side) {
    const page = latest.current[side];
    if (retiring() || page?.state !== "failed") return;
    if (phase.current === "rejected") restart();
    else void upload(side, { ...page, state: "uploading", message: undefined });
  }

  // Only restart after a definitive rejection. An uncertain save must replay
  // its original selection, even if the response was lost after attachment.
  function restart() {
    void retire("all");
  }

  async function retire(keep?: Side | "all") {
    if (retiring()) return false;
    phase.current = keep === "all" ? "restarting" : "discarding";
    setDiscarding(true);
    setDiscardError(false);
    setDraftId(undefined);
    if (keep === "all") {
      for (const side of sides) {
        const page = latest.current[side];
        if (page?.state === "failed") {
          update({
            ...latest.current,
            [side]: { ...page, state: "uploading", message: undefined },
          });
        }
      }
    }
    try {
      // DELETE also wins against an in-flight PUT. Only POST can create the
      // parent row. If allocation failed, no PUT could have started.
      const id = await draft.current?.catch(() => undefined);
      if (id) await requestPhotos(session, { draft: id }, "DELETE");
    } catch {
      // A lost acknowledgement may mean the ID is already gone. Keep it for
      // another idempotent DELETE, but never save or upload against it again.
      phase.current = "rejected";
      setDiscardError(keep !== "all");
      const failed: Pages = {};
      for (const side of sides) {
        const page = latest.current[side];
        if (!page) continue;
        // Keep the option to discard just the other page on a second attempt.
        failed[side] =
          side === keep && page.state === "ready"
            ? page
            : {
                ...page,
                state: "failed",
                message: "Your photo is still here. Retry to upload again.",
              };
      }
      update(failed);
      return false;
    } finally {
      setDiscarding(false);
    }
    draft.current = undefined;
    phase.current = "active";
    const local = latest.current;
    update({});
    for (const side of sides) {
      const page = local[side];
      if (page && (keep === "all" || keep === side)) {
        void upload(side, {
          image: page.image,
          previous: page.previous,
          version: ++sequence.current,
          state: "uploading",
        });
      }
    }
    return true;
  }

  // A rejected reading may refer to an expired draft or a newer retake.
  // Allocate a fresh pair from the local images. Never delete a newer pair.
  function renewForScan() {
    if (retiring()) return;
    draft.current = undefined;
    restart();
  }

  function discard(keep?: Side) {
    return retire(keep);
  }

  const present = sides.filter((side) => pages[side]);
  const ready = present.filter((side) => pages[side]?.state === "ready");
  const selection: PhotoSelection | undefined =
    draftId && ready.length && ready.length === present.length
      ? {
          draft_id: draftId,
          front: pages.front?.version,
          back: pages.back?.version,
        }
      : undefined;
  return {
    pages,
    choose,
    scanAvailable,
    renewForScan,
    retry,
    restart,
    discard,
    discarding,
    discardError,
    selection,
    present,
    ready,
  };
}

export type PhotoDraft = ReturnType<typeof usePhotos>;
