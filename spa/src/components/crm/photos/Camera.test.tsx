// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { ModalVisibility } from "../ui/feedback";
import { Camera } from "./Camera";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("stops active and late camera grants while staff access is suspended", async () => {
  const stop = vi.fn();
  const track = { stop, addEventListener: vi.fn() };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockResolvedValue(undefined);
  const camera = (visible: boolean) => (
    <ModalVisibility.Provider value={visible}>
      <Camera onPhoto={vi.fn()} />
    </ModalVisibility.Provider>
  );
  const view = render(camera(true));
  await waitFor(() => expect(play).toHaveBeenCalledOnce());
  view.rerender(camera(false));
  expect(stop).toHaveBeenCalledOnce();
  let grant!: () => void;
  getUserMedia.mockImplementationOnce(
    () => new Promise((resolve) => (grant = () => resolve(stream))),
  );
  view.rerender(camera(true));
  view.rerender(camera(false));
  await act(async () => grant());
  expect(stop).toHaveBeenCalledTimes(2);
  expect(play).toHaveBeenCalledOnce();
  view.rerender(camera(true));
  await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(3);
});
