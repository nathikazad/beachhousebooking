import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { parseSelection, sameSelection, type ScanDraftV1 } from "../../../utils/lib/crm/scan";
import type { PhotoSession } from "./requests";
import { requestScan, ScanError } from "./requestScan";
import { IntakeCamera } from "./IntakeCamera";
import { ScanReview } from "./ScanReview";
import type { PhotoDraft } from "./usePhotos";

type Props = {
  session: PhotoSession;
  backRef: React.Ref<() => void>;
  draft: PhotoDraft;
  onManual: () => void;
  onExit: () => void;
  reading?: ScanDraftV1;
  onRead: (reading: ScanDraftV1) => void;
  onImport?: (reading: ScanDraftV1, primary: number) => void;
};

export function ScanCamera({ session, backRef, draft, reading, onRead, onImport, ...navigation }: Props) {
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const active = useRef<AbortController>();
  const back = useRef<() => void>(null);
  const selection = draft.selection;
  const current = reading && sameSelection(reading.photos, selection) ? reading : undefined;
  useEffect(() => {
    setFailure("");
    setPending(false);
    setReview(false);
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [selection?.draft_id, selection?.front, selection?.back]);
  function cancel() {
    active.current?.abort();
    active.current = undefined;
    setPending(false);
  }
  useImperativeHandle(backRef, () => () => (active.current ? cancel() : back.current?.()));

  async function read() {
    if (active.current || !selection?.front || !selection.back) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setFailure("");
    const timer = setTimeout(() => {
      if (active.current === controller) {
        cancel();
        setFailure("Reading took too long.");
      }
    }, 55000);
    try {
      const result = await requestScan(session, parseSelection(selection), controller.signal);
      if (active.current !== controller) return;
      onRead(result);
      setReview(true);
    } catch (error) {
      if (active.current === controller)
        setFailure(error instanceof ScanError ? error.message : "Couldn’t read both pages.");
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = undefined;
        setPending(false);
      }
    }
  }
  if (review && current)
    return (
      <ScanReview
        draft={draft}
        backRef={back}
        reading={current}
        canImport={!!onImport}
        onBack={() => setReview(false)}
        onContinue={(primary) => (onImport ? onImport(current, primary) : navigation.onManual())}
      />
    );
  return (
    <IntakeCamera
      {...navigation}
      draft={draft}
      backRef={back}
      scan={{
        read,
        pending,
        failure,
        cancel,
        view: current ? () => setReview(true) : undefined,
      }}
    />
  );
}
