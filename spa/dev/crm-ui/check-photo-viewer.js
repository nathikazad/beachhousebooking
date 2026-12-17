// Run in T3 on either side of a two-page saved original, before scrolling or
// pressing Tab. Repeat after rotating. jsdom cannot measure a native sheet.
(async () => {
  const sheet = document.querySelector("dialog:modal");
  const title = sheet?.querySelector("h2")?.textContent;
  if (title !== "Front of form" && title !== "Back of form") throw Error("Open a saved original first");
  await document.fonts.ready;
  await Promise.all(sheet.getAnimations().map((animation) => animation.finished));
  const label = title === "Front of form" ? "View back page" : "View front page";
  const switches = [...sheet.querySelectorAll("button")].filter((button) => button.textContent === label);
  if (switches.length !== 1) throw Error(`Expected one ${label} button`);
  const button = switches[0];
  const box = button.getBoundingClientRect();
  const bounds = sheet.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = Math.max(bounds.left, viewport.offsetLeft);
  const top = Math.max(bounds.top, viewport.offsetTop);
  const right = Math.min(bounds.right, viewport.offsetLeft + viewport.width);
  const bottom = Math.min(bounds.bottom, viewport.offsetTop + viewport.height);
  if (box.left < left || box.top < top || box.right > right || box.bottom > bottom) {
    throw Error(`${label} outside the visible sheet at ${innerWidth}×${innerHeight} (y=${box.top}–${box.bottom})`);
  }
  if (button.disabled || box.width < 44 || box.height < 44) throw Error("Page switch unavailable or too small");
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!button.contains(hit) || !button.checkVisibility({ opacityProperty: true })) throw Error("Page switch covered");
  if (sheet.scrollWidth > sheet.clientWidth + 1) throw Error("Horizontal overflow");
  const content = sheet.querySelector('img, [role="status"], [role="alert"]');
  if (!content) throw Error("Missing original");
  if (content.matches("img")) {
    await content.decode();
    const visible = content.offsetWidth && content.offsetHeight && content.checkVisibility();
    if (!visible || content.alt !== title || getComputedStyle(content).objectFit !== "contain") {
      throw Error("Wrong, hidden or cropped original");
    }
  }
  const frame = content.parentElement;
  const area = frame.getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(sheet).getPropertyValue("--crm-safe-bottom")) || 0;
  if (area.top < box.bottom || area.bottom > bottom - inset + 1 || !area.height) {
    throw Error("Photo area must fit between the switch and the safe bottom edge");
  }
  // With very large text, the photo or Retry can scroll inside the remaining space.
  const item = content.getBoundingClientRect();
  const start = area.top - frame.scrollTop;
  const scrollable = ["auto", "scroll"].includes(getComputedStyle(frame).overflowY);
  const clipped = frame.scrollHeight > frame.clientHeight + 1 && !scrollable;
  if (item.top < start - 1 || item.bottom > start + frame.scrollHeight + 1 || clipped) {
    throw Error("Part of the original or recovery message is unreachable");
  }
  return { width: innerWidth, height: innerHeight, label, top: box.top, bottom: box.bottom };
})()
