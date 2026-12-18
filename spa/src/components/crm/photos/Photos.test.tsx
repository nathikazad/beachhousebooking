// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { maxPhotoBytes } from "../../../utils/lib/crm/photos";
import { stubDialog } from "../ui/stubDialog";
import { IntakeCamera, PhotoStatus } from "./IntakeCamera";
import { OriginalPhotos } from "./OriginalPhotos";
import { usePhotos } from "./usePhotos";
import { requestPhotos } from "./requests";

const session = {
  client: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "mock", user: { id: "a" } } },
      }),
    },
  } as unknown as SupabaseClient,
  staff: { auth_user_id: "a" },
  recheck: vi.fn(),
};
const mockFetch = vi.fn<typeof fetch>();
const page = (text: string) => new File([text], text + ".png", { type: "image/png" });
const put = (file: File) =>
  fireEvent.change(screen.getByLabelText("Choose photo"), {
    target: { files: [file] },
  });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const success = () => new Response(null, { status: 204 });
const allocation = () => Response.json({ draft_id: "form" }, { status: 201 });
const invalidImage = () => Response.json({ kind: "invalid", path: "image" }, { status: 400 });
const revoke = vi.fn();
beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", mockFetch);
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn((file: File) => "blob:" + file.name),
    revokeObjectURL: revoke,
  });
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function Session() {
  const [manual, setManual] = useState(false);
  const draft = usePhotos(session);
  return manual ? (
    <>
      <PhotoStatus draft={draft} onReview={() => setManual(false)} />
      <output>{JSON.stringify(draft.selection)}</output>
    </>
  ) : (
    <IntakeCamera draft={draft} onManual={() => setManual(true)} onExit={() => setManual(true)} />
  );
}

it.each(["front", "back"] as const)("replaces an unreadable %s without losing the other side", async (bad) => {
  const front = page("front");
  const back = page("back");
  const replacement = page("replacement");
  const badFront = bad === "front";
  const good = badFront ? "back" : "front";
  const status = badFront ? "Front needs replacing · Back uploaded" : "Front uploaded · Back needs replacing";
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(badFront ? invalidImage() : success())
    .mockResolvedValueOnce(badFront ? success() : invalidImage())
    .mockResolvedValueOnce(success());
  render(<Session />);
  put(front);
  if (badFront) {
    await screen.findByText("This photo couldn’t be read.");
    expect(screen.queryByText("Retry upload")).toBeNull();
    expect(screen.queryByText(/with the event when you save/)).toBeNull();
    expect(screen.queryByAltText("Front of form")).toBeNull();
  } else {
    await screen.findByText(/This photo stays with the event/);
  }
  click("Add back page");
  put(back);
  await screen.findByText(status);
  expect(screen.queryByText(/with the event when you save/)).toBeNull();
  expect(screen.queryByText("Retry upload")).toBeNull();
  click("Enter details instead");
  expect(screen.getByText(status)).toBeTruthy();
  expect(screen.queryByText(/draft_id/)).toBeNull();
  click("Review photos");
  expect(screen.getByRole("alert").textContent).toContain("won’t be attached");
  expect(screen.queryByAltText(/of form/)).toBeNull();
  click("Retake or choose another photo");
  click("Cancel retake");
  expect(screen.getByText(status)).toBeTruthy();
  click("Retake or choose another photo");
  put(replacement);
  await screen.findByText(/Both photos stay with the event/);
  click("View " + good + " page");
  expect(screen.getByAltText(/of form/).getAttribute("src")).toBe("blob:" + good + ".png");
  click("Continue to details");
  const expected = { draft_id: "form", front: badFront ? 3 : 1, back: badFront ? 2 : 3 };
  expect(screen.getByText(JSON.stringify(expected))).toBeTruthy();
  expect(mockFetch).toHaveBeenCalledTimes(4);
  expect(mockFetch.mock.calls[3][1]?.body).toBe(replacement);
});

it("keeps server-accepted originals when the device cannot display them", async () => {
  let finish!: (response: Response) => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    .mockResolvedValueOnce(success());
  render(<Session />);
  const original = page("valid");
  put(original);
  const preview = screen.getByAltText("Front of form") as HTMLImageElement;
  expect(preview.hidden).toBe(true);
  fireEvent.error(preview);
  await screen.findByText("Front uploading…");
  expect(screen.getByText("Preview unavailable on this device.")).toBeTruthy();
  expect(screen.queryByAltText("Front of form")).toBeNull();
  expect(screen.queryByText(/with the event when you save/)).toBeNull();
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  expect(mockFetch.mock.calls[1][1]?.body).toBe(original);
  await act(async () => finish(success()));
  expect(screen.getByText(/This photo stays with the event/)).toBeTruthy();
  expect(screen.queryByText("Retry upload")).toBeNull();
  click("Add back page");
  expect(revoke).toHaveBeenCalledWith("blob:valid.png");
  put(page("other"));
  const next = screen.getByAltText("Back of form") as HTMLImageElement;
  fireEvent.load(next);
  expect(next.hidden).toBe(false);
  expect(screen.queryByText(/Preview unavailable/)).toBeNull();
  await screen.findByText("Continue to details");
  click("Continue to details");
  expect(screen.getByText(JSON.stringify({ draft_id: "form", front: 1, back: 2 }))).toBeTruthy();
});

it("restores the previous photo at a higher version after a rejected retake", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(invalidImage())
    .mockResolvedValueOnce(success());
  render(<Session />);
  const original = page("original");
  put(original);
  await screen.findByText("Front uploaded");
  click("Retake");
  put(page("corrupt"));
  await screen.findByText("Use previous photo");
  expect(screen.queryByText("Retry upload")).toBeNull();
  click("Use previous photo");
  await screen.findByText("Front uploaded");
  expect(mockFetch.mock.calls[3][1]?.body).toBe(original);
  click("Enter details instead");
  expect(screen.getByText(JSON.stringify({ draft_id: "form", front: 3 }))).toBeTruthy();
});

it("allows discard without retry when both a corrupt and an oversized upload are rejected", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(invalidImage())
    .mockResolvedValueOnce(new Response("Too large", { status: 413 }))
    .mockResolvedValueOnce(success());
  render(<Session />);
  put(page("corrupt"));
  await screen.findByText("Front needs replacing");
  click("Add back page");
  // An oversized photo is resized on the device. This one can't be decoded.
  put(new File([new Uint8Array(maxPhotoBytes + 1)], "too-large.png", { type: "image/png" }));
  expect((await screen.findByRole("alert")).textContent).toContain("couldn’t be read");
  const sizeError = "This photo is still over 4 MB after resizing. Use the camera instead.";
  expect(mockFetch).toHaveBeenCalledTimes(2);
  put(page("large"));
  await screen.findByText(sizeError);
  await screen.findByText("Front needs replacing · Back needs replacing");
  expect(screen.queryByText("Retry upload")).toBeNull();
  expect(screen.queryByText(/with the event when you save/)).toBeNull();
  click("Discard");
  expect(screen.queryByText(/Keep .* only/)).toBeNull();
  click("Discard photos");
  await waitFor(() => expect(screen.queryByText("Discard photos")).toBeNull());
  expect(screen.queryByText("Review photos")).toBeNull();
  expect(mockFetch.mock.calls.at(-1)?.[1]?.method).toBe("DELETE");
});

it("keeps each page through denial, cancellation, outage, manual entry and a front retake", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockRejectedValueOnce(Error())
    .mockImplementation(async () => success());
  render(<Session />);
  await screen.findByText("Camera access is off");
  put(page("front"));
  await screen.findByText("Front uploaded");
  click("Add back page");
  put(page("back"));
  await screen.findByText("Upload failed. Your photo is still here.");
  expect(screen.queryByText(/with the event when you save/)).toBeNull();
  click("Enter details instead");
  expect(screen.getByText("Front uploaded · Back needs retry")).toBeTruthy();
  click("Review photos");
  click("Retry upload");
  await screen.findByText("Continue to details");
  click("View front page");
  click("Retake");
  put(new File(["x"], "bad.svg", { type: "image/svg+xml" }));
  expect(screen.getByRole("alert").textContent).toContain("JPEG");
  click("Cancel retake");
  expect(screen.getByAltText("Front of form").getAttribute("src")).toBe("blob:front.png");
  click("Retake");
  put(page("new"));
  await screen.findByText("Continue to details");
  click("View back page");
  expect(screen.getByAltText("Back of form").getAttribute("src")).toBe("blob:back.png");
  click("Continue to details");
  expect(screen.getByText(JSON.stringify({ draft_id: "form", front: 3, back: 2 }))).toBeTruthy();
  expect(revoke).toHaveBeenCalledWith("blob:back.png");
  expect(
    mockFetch.mock.calls
      .filter(([, init]) => init?.method === "PUT")
      .map(([, init]) => (init?.body as File).name),
  ).toEqual(["front.png", "back.png", "back.png", "new.png"]);
  expect(mockFetch.mock.calls[3][0]).toBe(mockFetch.mock.calls[2][0]);
  expect(mockFetch.mock.calls[3][1]?.body).toBe(mockFetch.mock.calls[2][1]?.body);
});

it("keeps a prior page when a replacement fails and retries an unconfirmed discard", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(success())
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(success());
  render(<Session />);
  put(page("front"));
  await screen.findByText("Front uploaded");
  click("Retake");
  put(page("new"));
  await screen.findByText("Use previous photo");
  click("Use previous photo");
  await screen.findByText("Front uploaded");
  expect(screen.getByAltText("Front of form").getAttribute("src")).toBe("blob:front.png");
  click("Discard");
  click("Keep photos");
  click("Discard");
  click("Discard photos");
  await screen.findByText(/confirm deletion/);
  click("Discard photos");
  await waitFor(() => expect(screen.queryByText("Front uploaded")).toBeNull());
  expect(mockFetch.mock.calls.slice(-2).every(([, init]) => init?.method === "DELETE")).toBe(true);
});

it("ignores late upload completion and blocks save until every current version is ready", async () => {
  let fail!: () => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    )
    .mockResolvedValueOnce(success());
  const { result } = renderHook(() => usePhotos(session));
  act(() => {
    result.current.choose("front", page("one"));
  });
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  expect(result.current.selection).toBeUndefined();
  await act(async () => {
    result.current.choose("front", page("two"));
  });
  await act(async () => fail());
  expect(result.current.selection).toEqual({ draft_id: "form", front: 2 });
});

it("does not send a photo with a different account’s credentials", async () => {
  await expect(
    requestPhotos({ ...session, staff: { auth_user_id: "b" } }, {}, "PUT", page("front")),
  ).rejects.toThrow();
  expect(session.recheck).toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
});

it("discovers a matched form after a revision without fetching progress or redownloading existing pages", async () => {
  const first = { draft_id: "one", sides: ["front"] };
  const second = { draft_id: "two", sides: ["back"] };
  mockFetch
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json([first]))
    .mockResolvedValueOnce(new Response("first"))
    .mockResolvedValueOnce(Response.json([second, first]))
    .mockResolvedValueOnce(new Response("second"));
  const viewer = (revision: number) => (
    <OriginalPhotos revision={revision} session={session} eventId="saved" />
  );
  const { rerender } = render(viewer(1));
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  expect(screen.queryByText("Original photos")).toBeNull();
  rerender(viewer(2));
  await screen.findByText("Front");
  rerender(viewer(3));
  await screen.findByText("Back");
  expect(screen.getByText("Front")).toBeTruthy();
  expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
    "/api/crm/photos?event=saved",
    "/api/crm/photos?event=saved",
    "/api/crm/photos?draft=one&side=front&thumb=1",
    "/api/crm/photos?event=saved",
    "/api/crm/photos?draft=two&side=back&thumb=1",
  ]);
});

it("clears the photo viewer on event changes, even if the previous fetch finishes later", async () => {
  let resolve!: (r: Response) => void;
  mockFetch
    .mockResolvedValueOnce(Response.json([{ draft_id: "one", sides: ["front", "back"] }]))
    .mockResolvedValueOnce(new Response("thumb"))
    .mockResolvedValueOnce(new Response("thumb"))
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValueOnce(Response.json([]));
  const { rerender } = render(<OriginalPhotos revision={1} session={session} eventId="one" />);
  await screen.findByText("View both");
  click("View both");
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(4));
  await act(async () => {
    rerender(
      <OriginalPhotos revision={1} session={{ ...session, staff: { ...session.staff } }} eventId="one" />,
    );
  });
  expect(mockFetch).toHaveBeenCalledTimes(4);
  rerender(<OriginalPhotos revision={1} session={session} eventId="two" />);
  await act(async () => resolve(new Response("photo")));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("View both")).toBeNull();
});

it("keeps the page switch in the saved photo header through loading, switching and retry", async () => {
  const front = Promise.withResolvers<Response>();
  mockFetch
    .mockResolvedValueOnce(Response.json([{ draft_id: "form", sides: ["front", "back"] }]))
    .mockResolvedValueOnce(new Response("thumb"))
    .mockResolvedValueOnce(new Response("thumb"))
    .mockReturnValueOnce(front.promise)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(new Response("back"));
  render(<OriginalPhotos revision={1} session={session} eventId="saved" />);
  const opener = await screen.findByRole("button", { name: "View both" });
  // A tap can open the sheet without moving focus to the trigger first.
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Front of form" });
  const toggle = screen.getByRole("button", { name: "View back page" });
  expect(dialog.querySelector("header")?.contains(toggle)).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("Opening photo");
  toggle.focus();
  front.resolve(new Response("front"));
  fireEvent.load(await screen.findByAltText("Front of form"));
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  await screen.findByRole("alert");
  expect(screen.getByRole("dialog", { name: "Back of form" })).toBe(dialog);
  expect(screen.getByRole("button", { name: "View front page" })).toBe(toggle);
  expect(document.activeElement).toBe(toggle);
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  fireEvent.click(retry);
  fireEvent.load(await screen.findByAltText("Back of form"));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Back of form" }));
  expect(screen.getByRole("button", { name: "View front page" })).toBe(toggle);
  click("Close");
  expect(document.activeElement).toBe(opener);
});

it("opens a single saved side without a switch and restores its page card on dismissal", async () => {
  mockFetch
    .mockResolvedValueOnce(Response.json([{ draft_id: "form", sides: ["back"] }]))
    .mockResolvedValueOnce(new Response("thumb"))
    .mockResolvedValueOnce(new Response("back"));
  render(<OriginalPhotos revision={1} session={session} eventId="saved" />);
  const card = await screen.findByRole("button", { name: "Back Page 2" });
  expect(screen.queryByText("View both")).toBeNull();
  fireEvent.click(card);
  fireEvent.load(await screen.findByAltText("Back of form"));
  expect(screen.queryByRole("button", { name: /View .* page/ })).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(card);
});

it("stops camera permission requests that finish after leaving", async () => {
  const stop = vi.fn();
  let resolve!: (s: unknown) => void;
  vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done as typeof resolve;
      }),
  );
  render(<Session />);
  click("Enter details instead");
  await act(async () => resolve({ getTracks: () => [{ stop }] }));
  expect(stop).toHaveBeenCalledTimes(1);
});

it("can finish manually with just the good page after an ambiguous second upload", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(success());
  render(<Session />);
  const original = page("front");
  put(original);
  await screen.findByText("Front uploaded");
  click("Add back page");
  put(page("bad"));
  await screen.findByText("Retry upload");
  click("Discard");
  click("Keep front only");
  await screen.findByText(JSON.stringify({ draft_id: "fresh", front: 3 }));
  expect(mockFetch.mock.calls[3][1]?.method).toBe("DELETE");
  expect(mockFetch.mock.calls[5][1]?.body).toBe(original);
});

it("doesn’t promise a deleted page after losing the keep-only acknowledgement", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(invalidImage())
    .mockRejectedValueOnce(Error("lost DELETE"))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(success());
  render(<Session />);
  const front = page("front");
  put(front);
  await screen.findByText("Front uploaded");
  click("Add back page");
  put(page("corrupt"));
  await screen.findByText("Back needs replacing", { exact: false });
  click("Keep only the front photo…");
  click("Keep front only");
  await screen.findByText(/confirm deletion/);
  click("Cancel");
  expect(screen.getByText("Front on this device · Back needs replacing")).toBeTruthy();
  expect(screen.queryByText("Retry upload")).toBeNull();
  expect(screen.queryByText(/with the event when you save/)).toBeNull();
  click("Discard");
  click("Keep front only");
  await screen.findByText(JSON.stringify({ draft_id: "fresh", front: 3 }));
  expect(mockFetch.mock.calls[6][1]?.body).toBe(front);
});

it("can restore the kept front after its fresh upload and a later restore both go offline", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(invalidImage())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(invalidImage())
    .mockRejectedValueOnce(Error("offline"))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(invalidImage())
    .mockResolvedValueOnce(success());
  render(<Session />);
  const front = page("front");
  put(front);
  await screen.findByText("Front uploaded");
  click("Add back page");
  put(page("corrupt back"));
  await screen.findByText("Keep only the front photo…");
  click("Keep only the front photo…");
  click("Keep front only");
  await screen.findByText("Front needs retry");
  click("Review photos");
  expect(screen.queryByText("Use previous photo")).toBeNull();
  click("Retake");
  put(page("corrupt front"));
  await screen.findByText("Use previous photo");
  click("Use previous photo");
  await screen.findByText("Retry upload");
  expect(screen.queryByText("Use previous photo")).toBeNull();
  click("Retry upload");
  await screen.findByText("Retry upload");
  expect(mockFetch.mock.calls[8][0]).toBe(mockFetch.mock.calls[7][0]);
  click("Retake");
  put(page("another corrupt front"));
  await screen.findByText("Use previous photo");
  click("Use previous photo");
  await screen.findByText("Front uploaded");
  expect(mockFetch.mock.calls.at(-1)?.[1]?.body).toBe(front);
  click("Enter details instead");
  expect(screen.getByText(JSON.stringify({ draft_id: "fresh", front: 7 }))).toBeTruthy();
});

const rejectedDraft = () => Response.json({ kind: "invalid", path: "photos.draft" }, { status: 400 });

it("keeps the original through a failed restart until the server rejects that photo", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockRejectedValueOnce(Error("lost DELETE"))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(invalidImage())
    .mockResolvedValueOnce(invalidImage());
  const { result } = renderHook(() => usePhotos(session));
  const front = page("front");
  await act(async () => {
    result.current.choose("front", front);
  });
  await act(async () => result.current.restart());
  await act(async () => {
    result.current.choose("front", page("corrupt"));
  });
  expect(result.current.pages.front?.previous).toBe(front);
  await act(async () => {
    result.current.choose("front", front);
  });
  expect(result.current.pages.front?.state).toBe("invalid");
  expect(result.current.pages.front?.previous).toBeUndefined();
  expect(result.current.pages.front).not.toHaveProperty("image");
});

it.each(["before", "after"])("honors image rejection %s a lost discard acknowledgement", async (order) => {
  let finishPut!: (response: Response) => void;
  let loseDelete!: () => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockImplementationOnce(() => new Promise((resolve) => (finishPut = resolve)))
    .mockImplementationOnce(() => new Promise((_, reject) => (loseDelete = reject)));
  const { result } = renderHook(() => usePhotos(session));
  const front = page("front");
  await act(async () => {
    result.current.choose("front", front);
  });
  await act(async () => {
    result.current.choose("front", page("corrupt"));
  });
  await act(async () => {
    void result.current.discard();
  });
  expect(result.current.discarding).toBe(true);
  if (order === "before") await act(async () => finishPut(invalidImage()));
  await act(async () => loseDelete());
  if (order === "after") await act(async () => finishPut(invalidImage()));
  expect(result.current.discardError).toBe(true);
  expect(result.current.selection).toBeUndefined();
  expect(result.current.pages.front?.state).toBe("invalid");
  expect(result.current.pages.front?.previous).toBe(front);
  expect(result.current.pages.front).not.toHaveProperty("image");
  await act(async () => result.current.retry("front"));
  expect(mockFetch).toHaveBeenCalledTimes(4);
});

it("never retries rejected bytes, even when a different page needs a fresh draft", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(invalidImage())
    .mockResolvedValueOnce(rejectedDraft())
    .mockRejectedValueOnce(Error("lost DELETE"))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(success());
  const { result } = renderHook(() => usePhotos(session));
  const corrupt = page("corrupt");
  const back = page("back");
  await act(async () => {
    result.current.choose("front", corrupt);
  });
  expect(result.current.pages.front?.state).toBe("invalid");
  await act(async () => result.current.retry("front"));
  expect(mockFetch).toHaveBeenCalledTimes(2);
  await act(async () => {
    result.current.choose("back", back);
  });
  await act(async () => result.current.retry("back"));
  expect(result.current.pages.front?.state).toBe("invalid");
  expect(result.current.pages.back?.state).toBe("failed");
  await act(async () => result.current.retry("back"));
  expect(result.current.pages.front?.state).toBe("invalid");
  expect(result.current.pages.back?.state).toBe("ready");
  expect(result.current.selection).toBeUndefined();
  const replacement = page("replacement");
  await act(async () => {
    result.current.choose("front", replacement);
  });
  expect(result.current.selection).toEqual({ draft_id: "fresh", front: 4, back: 3 });
  const uploads = mockFetch.mock.calls.filter(([, req]) => req?.method === "PUT");
  expect(uploads.map(([, req]) => (req?.body as File).name)).toEqual([
    "corrupt.png", "back.png", "back.png", "replacement.png",
  ]);
});

it("ignores a late image rejection after the rep has replaced that side", async () => {
  let finish!: (response: Response) => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    .mockResolvedValueOnce(success());
  const { result } = renderHook(() => usePhotos(session));
  await act(async () => {
    result.current.choose("front", page("corrupt"));
  });
  await act(async () => {
    result.current.choose("front", page("replacement"));
  });
  await act(async () => finish(invalidImage()));
  expect(result.current.selection).toEqual({ draft_id: "form", front: 2 });
});

it("retires a rejected draft once and retries both latest photos together", async () => {
  let deleted!: (response: Response) => void;
  let uploaded!: (response: Response) => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(rejectedDraft())
    .mockImplementationOnce(() => new Promise((resolve) => (deleted = resolve)))
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(success())
    .mockImplementationOnce(() => new Promise((resolve) => (uploaded = resolve)));
  const { result } = renderHook(() => usePhotos(session));
  const front = page("new front");
  const back = page("back");
  await act(async () => {
    result.current.choose("front", page("old front"));
    result.current.choose("back", back);
  });
  expect(result.current.pages.back?.state).toBe("failed");
  expect(mockFetch).toHaveBeenCalledTimes(3);
  await act(async () => {
    result.current.retry("back");
    result.current.retry("back");
  });
  expect(result.current.pages.back?.state).toBe("uploading");
  expect(result.current.pages.back).not.toHaveProperty("message");
  expect(mockFetch).toHaveBeenCalledTimes(4);
  expect(mockFetch).toHaveBeenLastCalledWith(
    "/api/crm/photos?draft=form",
    expect.objectContaining({
      method: "DELETE",
      headers: { Authorization: "Bearer mock" },
    }),
  );
  await act(async () => {
    result.current.choose("front", front);
    deleted(success());
  });
  expect(result.current.selection).toBeUndefined();
  expect(mockFetch.mock.calls.slice(4).map(([, init]) => init?.method)).toEqual(["POST", "PUT", "PUT"]);
  expect(mockFetch.mock.calls[5][1]?.body).toBe(front);
  expect(mockFetch.mock.calls[6][1]?.body).toBe(back);
  await act(async () => uploaded(success()));
  const selection = result.current.selection;
  expect(selection?.draft_id).toBe("fresh");
  expect(mockFetch.mock.calls.slice(5).map(([url]) => url)).toEqual([
    "/api/crm/photos?draft=fresh&side=front&version=" + selection?.front,
    "/api/crm/photos?draft=fresh&side=back&version=" + selection?.back,
  ]);
});

it.each(["success", "rejection"])("ignores a retired PUT %s when the fresh draft expires", async (outcome) => {
  let stale!: (response: Response) => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockImplementationOnce(() => new Promise((resolve) => (stale = resolve)))
    .mockResolvedValueOnce(rejectedDraft())
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(rejectedDraft())
    .mockResolvedValueOnce(success());
  const { result } = renderHook(() => usePhotos(session));
  await act(async () => {
    result.current.choose("front", page("front"));
    result.current.choose("back", page("back"));
  });
  await act(async () => result.current.retry("back"));
  await act(async () => stale(outcome === "success" ? success() : invalidImage()));
  expect(result.current.selection).toBeUndefined();
  expect(result.current.pages.front?.state).toBe("failed");
  expect(result.current.pages.back?.state).toBe("ready");
  expect(mockFetch).toHaveBeenCalledTimes(7);
});

it.each(["discard", "restart"] as const)("never reuses an ID after a lost %s DELETE", async (action) => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockRejectedValueOnce(Error("response lost"))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ draft_id: "fresh" }))
    .mockResolvedValueOnce(success());
  const { result } = renderHook(() => usePhotos(session));
  const original = page("front");
  await act(async () => {
    result.current.choose("front", original);
  });
  const submitted = result.current.selection;
  await act(async () => {
    if (action === "discard") expect(await result.current.discard()).toBe(false);
    else result.current.restart();
  });
  expect(result.current.selection).toBeUndefined();
  const failed = result.current.pages.front;
  expect(failed?.state === "failed" && failed.image).toBe(original);
  await act(async () => result.current.retry("front"));
  expect(mockFetch.mock.calls.slice(2).map(([, init]) => init?.method)).toEqual([
    "DELETE",
    "DELETE",
    "POST",
    "PUT",
  ]);
  expect(mockFetch.mock.calls[3][0]).toBe("/api/crm/photos?draft=form");
  expect(result.current.selection).toEqual({ draft_id: "fresh", front: 2 });
  expect(submitted).toEqual({ draft_id: "form", front: 1 });
});

it("uses the last confirmed photo when camera encoding finishes after an earlier upload", async () => {
  let uploaded!: (response: Response) => void;
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(success())
    .mockImplementationOnce(() => new Promise((resolve) => (uploaded = resolve)))
    .mockRejectedValueOnce(Error("offline"));
  const { result } = renderHook(() => usePhotos(session));
  const replacement = page("second");
  await act(async () => {
    result.current.choose("front", page("first"));
  });
  await act(async () => {
    result.current.choose("front", replacement);
  });
  const finishCapture = result.current.choose;
  await act(async () => uploaded(success()));
  await act(async () => {
    finishCapture("front", page("third"));
  });
  expect(result.current.pages.front?.previous).toBe(replacement);
});

it("retries an ordinary photo validation failure without replacing the draft", async () => {
  mockFetch
    .mockResolvedValueOnce(allocation())
    .mockResolvedValueOnce(Response.json({ kind: "invalid", path: "photos" }, { status: 400 }))
    .mockResolvedValueOnce(success());
  const { result } = renderHook(() => usePhotos(session));
  await act(async () => {
    result.current.choose("front", page("front"));
  });
  await act(async () => result.current.retry("front"));
  expect(mockFetch.mock.calls[2][0]).toBe(mockFetch.mock.calls[1][0]);
  expect(result.current.selection).toEqual({ draft_id: "form", front: 1 });
});
