// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { weddings } from "../../../../scripts/crm-chat-examples";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ContactSection } from "../contacts/SavedContacts";
import { dismissContactScreen } from "../contacts/controls";
import { demoHistory } from "./History";
import { stubDialog } from "../ui/stubDialog";
import styles from "./history.module.css";

beforeEach(stubDialog);
afterEach(cleanup);

function wedding(index = 0) {
  const examples = weddings[index].map((p, i) => ({
    ...p,
    eventId: "wedding",
    contactId: "contact" + i,
    personId: "person" + i,
  }));
  const event = {
    id: "wedding",
    contacts: examples.map((p, i) => ({
      id: p.contactId,
      person_id: p.personId,
      is_primary: !i,
      relationship: p.role,
      person: { full_name: p.name, phone_e164: p.phone },
    })),
    follow_ups: [],
  } as unknown as EventRecord;
  return { event, examples, history: demoHistory(examples), onChanged: vi.fn(), save: vi.fn() };
}

const button = (name: string) =>
  screen.getByRole("button", { name: new RegExp("WhatsApp history for " + name) });
const dialog = () => within(screen.getByRole("dialog"));

function trackResizes() {
  const observers = new Map<Element, () => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private resize: () => void) {}
    observe(node: Element) { observers.set(node, this.resize); }
    disconnect() {
      observers.forEach((callback, node) => {
        if (callback === this.resize) observers.delete(node);
      });
    }
  });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  return observers;
}

it("follows the latest message through resize, then holds a reading position until dismissal", async () => {
  const observers = trackResizes();
  const props = wedding();
  const view = (checking = false) => (
    <div role="tabpanel">
      <ContactSection {...props} checkingHistory={checking} stale={checking} />
    </div>
  );
  const { rerender } = render(view());
  const panel = screen.getByRole("tabpanel");
  const trigger = button("Meera");
  panel.scrollTop = 545;
  trigger.getBoundingClientRect = () => new DOMRect(20, 684 - panel.scrollTop, 280, 106);
  fireEvent.click(trigger); // A tap can activate a button without focusing it.
  expect(document.activeElement).toBe(dialog().getByRole("heading", { name: "Meera Iyer" }));
  const list = dialog().getByRole("region", { name: "Messages" });
  await userEvent.tab();
  expect(document.activeElement).toBe(list);

  // jsdom doesn't lay out the transcript. Model phone rotation and a rewrapped bubble.
  let height = 240;
  let content = 710;
  let bubbleTop = 82;
  const first = dialog().getByText(/Thanks for showing/).parentElement!;
  Object.defineProperties(list, {
    clientHeight: { get: () => height },
    scrollHeight: { get: () => content },
  });
  Object.defineProperties(first, {
    offsetTop: { get: () => bubbleTop },
    offsetHeight: { value: 92 },
  });
  const resize = () => act(() => observers.get(list)!());
  resize();
  expect(list.scrollTop).toBe(470);
  height = 432;
  content = 812;
  fireEvent.scroll(list, { target: { scrollTop: 250 } }); // Browser clamp before ResizeObserver
  resize();
  expect(list.scrollTop).toBe(380);

  fireEvent.scroll(list, { target: { scrollTop: 100 } });
  height = 280;
  bubbleTop = 97;
  resize();
  expect(list.scrollTop).toBe(115);
  rerender(view(true));
  expect(observers.has(list)).toBe(false);
  panel.scrollTop = 0;
  list.scrollTop = 0;
  rerender(view());
  expect(list.scrollTop).toBe(115);
  await userEvent.click(dialog().getByRole("button", { name: "Back" }));
  expect(observers.has(list)).toBe(false);
  expect(document.activeElement).toBe(trigger);
  expect(panel.scrollTop).toBe(545);
});

it("keeps the focused paging button visible on resize until the reader scrolls past it", async () => {
  const observers = trackResizes();
  render(<ContactSection {...wedding()} />);
  await userEvent.click(button("Meera"));
  const list = dialog().getByRole("region", { name: "Messages" });
  const action = within(list).getByRole("button", { name: "Load earlier messages" });
  let height = 320;
  let actionTop = 0;
  Object.defineProperties(list, {
    clientHeight: { get: () => height },
    scrollHeight: { value: 804 },
  });
  Object.defineProperties(action, {
    offsetTop: { get: () => actionTop },
    offsetHeight: { value: 44 },
  });
  const resize = () => act(() => observers.get(list)!());
  resize();
  await userEvent.tab();
  await userEvent.tab();
  expect(document.activeElement).toBe(action);
  fireEvent.scroll(list, { target: { scrollTop: 0 } });
  height = 180;
  actionTop = 220;
  resize();
  expect(list.scrollTop).toBe(actionTop);

  fireEvent.scroll(list, { target: { scrollTop: 624 } });
  expect(document.activeElement).toBe(action);
  height = 320;
  actionTop = 0;
  resize();
  expect(list.scrollTop).toBe(484);
});

it("keeps a partially visible message in view when rotation makes it shorter", async () => {
  const observers = trackResizes();
  render(<ContactSection {...wedding()} />);
  await userEvent.click(button("Meera"));
  const list = dialog().getByRole("region", { name: "Messages" });
  const first = within(list).getByText(/Thanks for showing/).parentElement!;
  let width = 320;
  let bubbleHeight = 104;
  Object.defineProperties(list, {
    clientWidth: { get: () => width },
    clientHeight: { value: 180 },
    scrollHeight: { value: 800 },
  });
  Object.defineProperties(first, {
    offsetTop: { value: 82 },
    offsetHeight: { get: () => bubbleHeight },
  });
  const resize = () => act(() => observers.get(list)!());
  resize();
  fireEvent.scroll(list, { target: { scrollTop: 172 } });
  width = 568;
  bubbleHeight = 83;
  resize();
  expect(first.offsetTop + first.offsetHeight - list.scrollTop).toBe(14);
});

it("holds the first visible message through both prepends, including removal of the paging button", async () => {
  const observers = trackResizes();
  render(<ContactSection {...wedding()} />);
  await userEvent.click(button("Meera"));
  const list = dialog().getByRole("region", { name: "Messages" });
  const bubbles = () => Array.from(list.querySelectorAll<HTMLElement>("[data-direction]"));
  const action = within(list).getByRole("button", { name: "Load earlier messages" });
  Object.defineProperties(list, {
    clientHeight: { value: 240 },
    scrollHeight: { get: () => bubbles().length * 100 + 82 },
  });
  act(() => observers.get(list)!());
  for (const count of [12, 14]) {
    const first = bubbles()[0];
    Object.defineProperties(first, {
      offsetTop: { get: () => (list.contains(action) ? 82 : 38) + bubbles().indexOf(first) * 100 },
      offsetHeight: { value: 90 },
    });
    fireEvent.scroll(list, { target: { scrollTop: 10 } });
    await userEvent.click(action);
    expect(bubbles()).toHaveLength(count);
    expect(first.offsetTop - list.scrollTop).toBe(72);
  }
});

it("keeps Back and the shared warning above inline notices and preserves Home as they rewrap", async () => {
  const observers = trackResizes();
  render(<ContactSection {...wedding(1)} />);
  await userEvent.click(button("Asha"));
  const region = dialog().getByRole("region", { name: "Messages" });
  const area = region.parentElement!;
  // React moves the notices between two parents and creates a fresh element.
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains(styles.info) ? 220 : 0;
  });
  onTestFinished(() => { height.mockRestore(); });
  function resize(height: number) {
    Object.defineProperty(area, "clientHeight", { configurable: true, value: height });
    act(() => observers.get(area)!());
  }
  resize(250);
  expect(region.contains(dialog().getByRole("button", { name: "Back" }))).toBe(false);
  expect(region.contains(dialog().getByText("Shared number · Partial history"))).toBe(false);
  expect(within(region).getByText("Partial history")).toBeTruthy();
  expect(within(region).getByText(/can’t tell who sent/)).toBeTruthy();
  expect(within(region).getByText(/Recipient unconfirmed/)).toBeTruthy();

  // At Home the inline notices fill the viewport. Narrowing wraps them onto more lines.
  let width = 390;
  let bubbleTop = 260;
  Object.defineProperties(region, {
    clientWidth: { get: () => width },
    clientHeight: { value: 200 },
    scrollHeight: { get: () => bubbleTop + 350 },
  });
  region.querySelectorAll("[data-direction]").forEach((row, index) => {
    Object.defineProperties(row, {
      offsetTop: { get: () => bubbleTop + index * 110 },
      offsetHeight: { value: 100 },
    });
  });
  act(() => observers.get(region)!());
  fireEvent.scroll(region, { target: { scrollTop: 0 } });
  width = 320;
  bubbleTop += 146;
  act(() => observers.get(region)!());
  expect(region.scrollTop).toBe(0);

  resize(600);
  expect(dialog().queryByText("Shared number · Partial history")).toBeNull();
  expect(within(region).queryByText("Partial history")).toBeNull();
  expect(dialog().getByText("Partial history")).toBeTruthy();
});

it("keeps an empty history and its details keyboard reachable when the screen is short", async () => {
  const observers = trackResizes();
  render(<ContactSection {...wedding()} />);
  await userEvent.click(button("Nisha"));
  const region = dialog().getByRole("region", { name: "Conversation status" });
  const area = region.parentElement!;
  Object.defineProperty(area, "clientHeight", { value: 80 });
  act(() => observers.get(area)!());
  await userEvent.tab();
  expect(document.activeElement).toBe(region);
  expect(region.textContent).toContain("No outgoing messages");
  expect(region.textContent).toContain("No messages yet");
  await userEvent.tab({ shift: true });
  expect(document.activeElement).toBe(dialog().getByRole("button", { name: "Back" }));
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(button("Nisha"));
});

it("shows only the chosen thread, paging across a day, with independent dialing and focus return", async () => {
  const props = wedding();
  render(<ContactSection {...props} />);
  const trigger = button("Meera");
  const phone = screen.getByRole("link", { name: "Call Meera Iyer" });
  expect(phone.getAttribute("href")).toBe("tel:" + props.examples[0].phone);
  expect(trigger.contains(phone)).toBe(false);
  await userEvent.click(trigger);
  expect(dialog().getByText(/4:30 pm/, { selector: "span" })).toBeTruthy();
  expect(dialog().getByText(/both evenings/)).toBeTruthy();
  expect(dialog().queryByText(/garden entrance/)).toBeNull();
  expect(dialog().queryByRole("textbox")).toBeNull();
  expect(dialog().queryByRole("button", { name: /send/i })).toBeNull();
  await userEvent.click(dialog().getByText("Load earlier messages"));
  expect(document.activeElement).toBe(dialog().getByRole("region", { name: "Messages" }));
  expect(dialog().getByText(/garden entrance/)).toBeTruthy();
  expect(dialog().getAllByText(/Mon, 14 Dec/)).toHaveLength(1);
  await userEvent.click(dialog().getByText("Load earlier messages"));
  expect(document.activeElement).toBe(dialog().getByRole("region", { name: "Messages" }));
  expect(dialog().queryByText("Load earlier messages")).toBeNull();
  act(() => {
    expect(dismissContactScreen()).toBe(true);
  });
  expect(document.activeElement).toBe(trigger);
  await userEvent.click(button("Rohan"));
  expect(dialog().getByText(/brother Rohan/)).toBeTruthy();
  expect(dialog().queryByText(/both evenings/)).toBeNull();
  await userEvent.click(dialog().getByRole("button", { name: "Back" }));
  await userEvent.click(button("Nisha"));
  expect(dialog().getByText("No messages yet")).toBeTruthy();
  expect(dialog().queryByText(/Last contacted/)).toBeNull();
  expect(props.save).not.toHaveBeenCalled();
  expect(props.onChanged).not.toHaveBeenCalled();
});

it("keeps separate shared-number transcripts and removes an open thread on identity or access change", async () => {
  const props = wedding(1);
  const { rerender } = render(<ContactSection {...props} />);
  expect(screen.getAllByText("Shared number")).toHaveLength(2);
  await userEvent.click(button("Asha"));
  expect(dialog().getByText(/can’t tell who sent/)).toBeTruthy();
  expect(dialog().getByText(/Recipient unconfirmed · Visits/)).toBeTruthy();
  expect(dialog().queryByText(/tasting/)).toBeNull();
  const [first] = props.event.contacts;
  rerender(<ContactSection {...props} event={{ ...props.event, contacts: [first] }} />);
  expect(dialog().getByText(/can’t tell who sent/)).toBeTruthy();
  rerender(
    <ContactSection
      {...props}
      event={{ ...props.event, contacts: [{ ...first, person_id: "replacement" }] }}
    />,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText(/Last contacted/)).toBeNull();
  rerender(<ContactSection {...props} />);
  await userEvent.click(button("Leela"));
  expect(dialog().getByText(/tasting/)).toBeTruthy();
  expect(dialog().getByText(/Sync failed/)).toBeTruthy();
  rerender(<ContactSection {...props} history={undefined} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText(/tasting/)).toBeNull();
  expect(screen.queryByRole("button", { name: /WhatsApp/ })).toBeNull();
  expect(screen.getAllByRole("link")).toHaveLength(3);
});

it("suspends the open dialog during verification, restores matching history and drops it on failure", async () => {
  const props = wedding();
  const { rerender } = render(<ContactSection {...props} />);
  await userEvent.click(button("Meera"));
  await userEvent.click(dialog().getByText("Load earlier messages"));
  rerender(<ContactSection {...props} checkingHistory stale />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getAllByText("Checking history…")).toHaveLength(3);
  expect(button("Meera").hasAttribute("disabled")).toBe(true);
  rerender(<ContactSection {...props} />);
  expect(dialog().getByText(/garden entrance/)).toBeTruthy();
  rerender(<ContactSection {...props} checkingHistory stale />);
  rerender(<ContactSection {...props} stale />);
  expect(screen.queryByText(/garden entrance/)).toBeNull();
  expect(screen.queryByRole("button", { name: /WhatsApp/ })).toBeNull();
  expect(screen.getByText("Rohan Iyer")).toBeTruthy();
  rerender(<ContactSection {...props} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button("Meera").hasAttribute("disabled")).toBe(false);
});
