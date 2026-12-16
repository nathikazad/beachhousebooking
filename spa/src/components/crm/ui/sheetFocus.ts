// Native scrolling sees the input, not its outlined label or a sticky action row.
export function watchSheetFocus(sheet: HTMLDialogElement) {
  function reveal() {
    const viewport = sheet.getBoundingClientRect();
    const actions = sheet.querySelector<HTMLElement>("[data-sheet-actions]");
    const target = document.activeElement;
    // Native date and time subfields don't always match :focus-visible on Tab.
    const field =
      target instanceof HTMLElement &&
      target.closest("dialog") === sheet &&
      target.matches("input:not([type=radio]), select, textarea, :is(button, a, input):focus-visible")
        ? target.closest("label") ?? target
        : null;
    const box = field?.getBoundingClientRect();
    const inset = 4; // 2px outline, 1px offset and room for subpixel rounding
    let bottom = viewport.bottom;
    if (actions) {
      // Let oversized errors or stacked actions scroll with the rest of the form.
      const height = actions.offsetHeight;
      const available = viewport.height - height;
      const outside = box && !actions.contains(field);
      const tooTall = height > available || (outside && box.height + 2 * inset > available);
      actions.toggleAttribute("data-in-flow", !!tooTall);
      if (outside && getComputedStyle(actions).position === "sticky") {
        // Reserve the full row even if only part of it is sticky before scrolling.
        bottom -= height;
      }
    }
    if (!box) return;
    const above = box.top - viewport.top - inset;
    const below = box.bottom - bottom + inset;
    if (above < 0) sheet.scrollTop += Math.floor(above);
    else if (below > 0) sheet.scrollTop += Math.ceil(below);
  }

  sheet.addEventListener("focusin", reveal);
  const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reveal) : null;
  resize?.observe(sheet);
  if (sheet.firstElementChild) resize?.observe(sheet.firstElementChild);
  return () => {
    sheet.removeEventListener("focusin", reveal);
    resize?.disconnect();
  };
}
