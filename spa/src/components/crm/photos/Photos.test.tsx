// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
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

const rejectedDraft = () => Response.json({ kind: "invalid", path: "photos.draft" }, { status: 400 });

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

it("ignores a retired PUT and waits for another retry if the new draft also expires", async () => {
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
  await act(async () => stale(success()));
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
  expect(result.current.pages.front?.state).toBe("failed");
  expect(result.current.pages.front?.image).toBe(original);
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
