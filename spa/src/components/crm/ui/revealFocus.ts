export const focusInset = 4; // 2px outline, 1px offset and room for subpixel rounding

export function revealFocus(
  area: HTMLElement,
  target: HTMLElement,
  top: number,
  bottom: number,
  field = target.closest("label") ?? target,
) {
  if (bottom <= top) return;
  const room = bottom - top - 2 * focusInset;
  let { top: start, bottom: end } = field.getBoundingClientRect();
  if (end - start > room && field !== target) {
    const control = target.getBoundingClientRect();
    start = control.top;
    // When the label cannot fit, keep the control and its feedback together if possible.
    if (!field.hasAttribute("data-sheet-field") || end - start > room) end = control.bottom;
  }
  const above = start - top - focusInset;
  const below = end - bottom + focusInset;
  if (above < 0 || end - start > room) area.scrollTop += Math.floor(above);
  else if (below > 0) area.scrollTop += Math.ceil(below);
}
