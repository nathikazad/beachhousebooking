import { focusInset, revealFocus } from "./revealFocus";

// Native scrolling sees the input, not its outlined label or a sticky action row.
export function watchSheetFocus(sheet: HTMLDialogElement) {
  const findActions = () => sheet.querySelector<HTMLElement>("[data-sheet-actions]");
  let actions = findActions();
  const findError = () => actions?.querySelector<HTMLElement>('[role="alert"]');
  let error = findError();

  function focusedControl() {
    const target = document.activeElement;
    // Native date and time subfields don't always match :focus-visible on Tab.
    return target instanceof HTMLElement &&
      target.closest("dialog") === sheet &&
      target.matches("input:not([type=radio]), select, textarea, [data-sheet-instruction], :is(button, a, input):focus-visible")
      ? target
      : null;
  }

  // A field can opt in to keeping feedback outside its label in view too.
  function focusBox(target: HTMLElement | null) {
    return target?.closest<HTMLElement>("[data-sheet-field]") ?? target?.closest("label") ?? target;
  }

  function reveal(target: HTMLElement | null) {
    const viewport = sheet.getBoundingClientRect();
    if (!viewport.height) return;
    const field = focusBox(target);
    let bottom = viewport.bottom;
    if (actions) {
      const height = actions.offsetHeight;
      const available = viewport.height - height;
      const outside = field && !actions.contains(field) ? field : null;
      const tooTall = height > available ||
        (outside !== null && outside.getBoundingClientRect().height + 2 * focusInset > available);
      actions.toggleAttribute("data-in-flow", tooTall);
      if (outside && getComputedStyle(actions).position === "sticky") {
        // Reserve the full row even if only part of it is sticky before scrolling.
        bottom -= height;
      }
    }
    if (!field || !target) return;
    // An action can move from the sticky row to the end of the form.
    revealFocus(sheet, target, viewport.top, bottom, field);
  }

  const resize = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => reveal(focusedControl()))
    : null;
  resize?.observe(sheet);
  if (actions) resize?.observe(actions);
  let observedField: HTMLElement | null = null;
  function onFocus() {
    const target = focusedControl();
    if (observedField) resize?.unobserve(observedField);
    observedField = focusBox(target);
    if (observedField) resize?.observe(observedField);
    if (target) reveal(target);
  }

  // The editor mounts its actions after loading. Unrelated details can grow
  // while the user scrolls away from a focused field to read them.
  const changes = new MutationObserver(() => {
    const next = findActions();
    if (actions !== next) {
      if (actions) resize?.unobserve(actions);
      actions = next;
      if (actions) resize?.observe(actions);
    }
    const message = findError();
    if (message === error) return;
    error = message;
    // Pending moves focus to the heading. Respect any subsequent focus change.
    if (message && document.activeElement === sheet.querySelector("header > h2")) reveal(message);
  });
  changes.observe(sheet, { childList: true, subtree: true });
  sheet.addEventListener("focusin", onFocus);
  return () => {
    sheet.removeEventListener("focusin", onFocus);
    resize?.disconnect();
    changes.disconnect();
  };
}
