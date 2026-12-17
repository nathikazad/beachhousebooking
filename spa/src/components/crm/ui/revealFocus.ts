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
  let box = field.getBoundingClientRect();
  if (box.height > room && field !== target) box = target.getBoundingClientRect();
  const above = box.top - top - focusInset;
  const below = box.bottom - bottom + focusInset;
  if (above < 0 || box.height > room) area.scrollTop += Math.floor(above);
  else if (below > 0) area.scrollTop += Math.ceil(below);
}
