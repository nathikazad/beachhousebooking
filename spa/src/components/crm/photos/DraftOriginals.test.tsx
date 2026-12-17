// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Side } from "../../../utils/lib/crm/photos";
import { stubDialog } from "../ui/stubDialog";
import { DraftOriginals, ViewOriginals } from "./DraftOriginals";
import type { PhotoDraft } from "./usePhotos";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Editor({ pages }: { pages: PhotoDraft["pages"] }) {
  const [side, setSide] = useState<Side>();
  return (
    <DraftOriginals photos={{ pages, present: ["front", "back"] }} side={side} onView={setSide}>
      <ViewOriginals />
    </DraftOriginals>
  );
}

it("drops a rejected retake from the open viewer and keeps only the other side available", () => {
  stubDialog();
  const createObjectURL = vi.fn((file: File) => "blob:" + file.name);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  const front = new File(["new"], "retake");
  const back = {
    state: "ready",
    image: new File(["other"], "back"),
    version: 2,
  } as const;
  const rejected = {
    state: "invalid",
    previous: new File(["old"], "old"),
    message: "Unreadable.",
  } as const;
  const { rerender } = render(
    <Editor pages={{ front: { state: "uploading", image: front, version: 3 }, back }} />,
  );
  const opener = screen.getByRole("button", { name: "View both photos" });
  fireEvent.click(opener);
  const toggle = screen.getByRole("button", { name: "View back page" });
  expect(screen.getByRole("dialog").querySelector("header")?.contains(toggle)).toBe(true);
  expect(screen.getByAltText("Front of form").getAttribute("src")).toBe("blob:retake");
  rerender(<Editor pages={{ front: rejected, back }} />);
  expect(screen.getByRole("alert").textContent).toContain("won’t be attached");
  expect(screen.queryByAltText("Front of form")).toBeNull();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:retake");
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(createObjectURL.mock.calls[0][0]).toBe(front);
  toggle.focus();
  fireEvent.click(toggle);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Back of form" }));
  expect(screen.queryByText("View front page")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(opener);
  fireEvent.click(screen.getByRole("button", { name: "View original" }));
  expect(screen.getByAltText("Back of form").getAttribute("src")).toBe("blob:back");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  rerender(<Editor pages={{ front: rejected, back: rejected }} />);
  expect(screen.queryByRole("button")).toBeNull();
});
