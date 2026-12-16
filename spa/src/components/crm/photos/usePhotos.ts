import { useRef, useState } from "react";
import {
  imageTypes,
  maxPhotoBytes,
  sides,
  type PhotoSelection,
  type Side,
} from "../../../utils/lib/crm/photos";
import { PhotoError, requestPhotos, type PhotoSession } from "./requests";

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
  const deleting = useRef(false);
  const [draftId, setDraftId] = useState<string>();

  function start() {
    if (!draft.current) {
      draft.current = requestPhotos(session, {}, "POST")
        .then(async (response) => {
          const { draft_id } = await response.json();
          if (typeof draft_id !== "string") throw Error();
          setDraftId(draft_id);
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
    function finish(result: Page) {
      setPages((old) => (old[side]?.version === page.version ? { ...old, [side]: result } : old));
    }
    setPages((old) => ({ ...old, [side]: page }));
    try {
      const id = await start();
      if (deleting.current) throw Error();
      await requestPhotos(session, { draft: id, side, version: String(page.version) }, "PUT", page.image);
      finish({ ...page, state: "ready", previous: undefined });
    } catch (error) {
      finish({
        ...page,
        state: "failed",
        message: error instanceof PhotoError ? error.message : "Upload failed. Your photo is still here.",
      });
    }
  }

  function choose(side: Side, image: Blob) {
    if (deleting.current) return;
    if (!image.size || !imageTypes.includes(image.type)) return "Choose a JPEG, PNG or WebP photo.";
    if (image.size > maxPhotoBytes) return "Choose a photo up to 4 MB or use the camera.";
    const current = pages[side];
    void upload(side, {
      image,
      version: ++sequence.current,
      state: "uploading",
      previous: current?.state === "ready" ? current.image : current?.previous,
    });
  }

  function retry(side: Side) {
    const page = pages[side];
    if (!deleting.current && page?.state === "failed") {
      void upload(side, { ...page, state: "uploading", message: undefined });
    }
  }

  // Only restart after a definitive rejection. An uncertain save must replay
  // its original selection, even if the response was lost after attachment.
  function restart() {
    draft.current = undefined;
    setDraftId(undefined);
    for (const side of sides) {
      const page = pages[side];
      if (page) void upload(side, { ...page, version: ++sequence.current, state: "uploading" });
    }
  }

  async function discard(keep?: Side) {
    if (deleting.current) return false;
    deleting.current = true;
    setDiscarding(true);
    setDiscardError(false);
    try {
      // If allocation failed, no PUT could have started. DELETE also wins
      // against an in-flight PUT as only POST can create the parent row.
      const id = await draft.current?.catch(() => undefined);
      if (id) await requestPhotos(session, { draft: id }, "DELETE");
      draft.current = undefined;
      setDraftId(undefined);
      setPages({});
      // A failed response may hide a completed PUT. Retire the entire ID so
      // a delayed upload cannot add the rejected page back to the selection.
      if (keep && pages[keep]) {
        void upload(keep, { image: pages[keep].image, version: ++sequence.current, state: "uploading" });
      }
      return true;
    } catch {
      setDiscardError(true);
      return false;
    } finally {
      deleting.current = false;
      setDiscarding(false);
    }
  }
  const present = sides.filter((side) => pages[side]);
  const ready = present.filter((side) => pages[side]?.state === "ready");
  const selection: PhotoSelection | undefined =
    draftId && ready.length && ready.length === present.length
      ? { draft_id: draftId, front: pages.front?.version, back: pages.back?.version }
      : undefined;
  return { pages, choose, retry, restart, discard, discarding, discardError, selection, present, ready };
}

export type PhotoDraft = ReturnType<typeof usePhotos>;
