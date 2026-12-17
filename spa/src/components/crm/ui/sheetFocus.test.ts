// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from "vitest";
import { watchSheetFocus } from "./sheetFocus";

function setup() {
  const observed = new Set<Element>();
  let resize = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe(element: Element) { observed.add(element); }
    unobserve(element: Element) { observed.delete(element); }
    disconnect() { observed.clear(); }
  });
  const sheet = document.createElement("dialog");
  sheet.open = true;
  sheet.innerHTML = `<div>
    <header><h2 tabindex="-1">Follow-up</h2></header>
    <label>Contact<select></select></label>
    <div role="status" tabindex="-1"></div>
  </div>`;
  document.body.append(sheet);
  const content = sheet.firstElementChild!;
  const heading = sheet.querySelector("h2")!;
  const actions = document.createElement("div");
  actions.dataset.sheetActions = "";
  const button = document.createElement("button");
  actions.append(button);

  // Model the sheet's scroll coordinates since jsdom doesn't lay out elements.
  let height = 270;
  sheet.getBoundingClientRect = () => new DOMRect(0, 0, 320, height);
  const stop = watchSheetFocus(sheet);
  onTestFinished(() => {
    stop();
    sheet.remove();
    vi.unstubAllGlobals();
  });
  function resized(element: Element) {
    if (observed.has(element)) resize();
  }
  function viewport(next: number) {
    height = next;
    resized(sheet);
  }
  function expectVisible(element: HTMLElement) {
    const box = element.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(height);
  }
  return { sheet, content, heading, actions, button, viewport, resized, expectVisible };
}

it("uses the focused button's new position when actions unstick and stick again", async () => {
  const { sheet, content, actions, button, viewport, resized, expectVisible } = setup();
  viewport(510);
  Object.defineProperty(actions, "offsetHeight", { value: 170 });
  button.getBoundingClientRect = () => {
    const top = actions.hasAttribute("data-in-flow")
      ? 740 - sheet.scrollTop
      : sheet.getBoundingClientRect().bottom - 80;
    return new DOMRect(24, top, 272, 68);
  };
  content.append(actions);
  await Promise.resolve();
  resized(actions);
  sheet.scrollTop = 500;
  button.focus();
  sheet.scrollTop = 0;
  viewport(270);
  expect(actions.hasAttribute("data-in-flow")).toBe(true);
  expectVisible(button);
  sheet.scrollTop = 0;
  viewport(510);
  expect(actions.hasAttribute("data-in-flow")).toBe(false);
  expectVisible(button);
  expect(sheet.scrollTop).toBe(0);
});

it("prioritizes the native select when the contact label is taller than the sheet", () => {
  const { sheet, expectVisible } = setup();
  const select = sheet.querySelector("select")!;
  sheet.querySelector("label")!.getBoundingClientRect = () => new DOMRect(24, 20 - sheet.scrollTop, 272, 420);
  select.getBoundingClientRect = () => new DOMRect(24, 390 - sheet.scrollTop, 272, 40);
  select.focus();
  expectVisible(select);
});

it("keeps the visit note and its counter visible as the sheet shrinks or the error wraps", () => {
  const { sheet, content, viewport, resized, expectVisible } = setup();
  const field = document.createElement("div");
  field.dataset.sheetField = "";
  field.innerHTML = "<label>Notes<textarea></textarea></label><p>2,000 of 2,000 characters</p>";
  content.append(field);
  const input = field.querySelector("textarea")!;
  const message = field.querySelector("p")!;
  let height = 110;
  const box = (top: number, size: number) => new DOMRect(24, top - sheet.scrollTop, 272, size);
  field.getBoundingClientRect = () => box(140, height);
  field.querySelector("label")!.getBoundingClientRect = () => box(140, 85);
  input.getBoundingClientRect = () => box(180, 40);
  message.getBoundingClientRect = () => box(230, height - 90);
  input.focus();
  viewport(230);
  expectVisible(field);
  height = 150;
  resized(field);
  expectVisible(field);
  // The label no longer fits, but the note and wrapped correction still do.
  viewport(130);
  expectVisible(input);
  expectVisible(message);
  viewport(70);
  expectVisible(input);
  expect(document.activeElement).toBe(input);
});

it("keeps a focused step instruction clear of sticky actions when enlarged text wraps", async () => {
  const { sheet, content, actions, resized, expectVisible } = setup();
  const requirement = document.createElement("p");
  requirement.tabIndex = -1;
  requirement.dataset.sheetInstruction = "";
  let height = 150;
  requirement.getBoundingClientRect = () => new DOMRect(24, 90 - sheet.scrollTop, 272, height);
  Object.defineProperty(actions, "offsetHeight", { value: 80 });
  const style = document.createElement("style");
  style.textContent = "[data-sheet-actions]:not([data-in-flow]) { position: sticky }";
  content.append(style, requirement, actions);
  await Promise.resolve();
  requirement.focus();
  expect(requirement.getBoundingClientRect().bottom).toBeLessThanOrEqual(270 - 80);
  height = 220;
  resized(requirement);
  expect(actions.hasAttribute("data-in-flow")).toBe(true);
  expectVisible(requirement);
});

it("reveals a new footer error once without moving focus or following later scrolls", async () => {
  const { sheet, content, heading, actions, resized, expectVisible } = setup();
  heading.focus();
  content.append(actions);
  await Promise.resolve();
  const error = document.createElement("p");
  error.setAttribute("role", "alert");
  error.getBoundingClientRect = () =>
    new DOMRect(24, actions.hasAttribute("data-in-flow") ? 606 - sheet.scrollTop : 0, 272, 204);
  Object.defineProperty(actions, "offsetHeight", { value: 402 });
  actions.prepend(error);
  await Promise.resolve();
  resized(actions);
  expect(document.activeElement).toBe(heading);
  expect(actions.hasAttribute("data-in-flow")).toBe(true);
  expectVisible(error);
  sheet.scrollTop = 0;
  resized(actions);
  expect(sheet.scrollTop).toBe(0);

  const assignment = sheet.querySelector<HTMLElement>('[role="status"]')!;
  error.remove();
  await Promise.resolve();
  assignment.focus();
  actions.prepend(error);
  await Promise.resolve();
  resized(actions);
  expect(document.activeElement).toBe(assignment);
  expect(sheet.scrollTop).toBe(0);
});

it("handles late editor actions but leaves manual scrolling intact as assignment details load", async () => {
  const { sheet, content, actions, resized, expectVisible } = setup();
  Object.defineProperty(actions, "offsetHeight", { value: 170 });
  content.append(actions);
  await Promise.resolve();
  resized(actions);
  expect(actions.hasAttribute("data-in-flow")).toBe(true);
  expect(sheet.scrollTop).toBe(0);
  const label = sheet.querySelector("label")!;
  label.getBoundingClientRect = () => new DOMRect(24, 40 - sheet.scrollTop, 272, 66);
  sheet.querySelector("select")!.focus();
  expectVisible(label);
  sheet.scrollTop = 500;
  content.querySelector('[role="status"]')!.textContent = "Currently assigned to another rep";
  await Promise.resolve();
  resized(content);
  expect(sheet.scrollTop).toBe(500);
});
