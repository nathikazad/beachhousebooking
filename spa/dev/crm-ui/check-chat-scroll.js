// Run on Meera's freshly opened local demo. Native dialog overflow needs a real layout engine.
(async () => {
  await document.fonts.ready;
  const dialog = document.querySelector("dialog[open][data-contact-screen]");
  const messages = dialog?.querySelector('[role="region"][aria-label="Messages"]');
  if (!messages || !dialog.matches('[aria-label="WhatsApp history for Meera Iyer"]')) {
    throw Error("Open Meera Iyer’s WhatsApp demo first");
  }
  const back = dialog.querySelector('button[aria-label="Back"]');
  const panel = dialog.closest('[role="tabpanel"]');
  const panelTop = panel.scrollTop;
  const frame = () => new Promise(requestAnimationFrame);
  const box = (node) => node.getBoundingClientRect();
  const rows = () => messages.querySelectorAll("[data-direction]");
  const counts = [];

  function check(condition, failure) {
    if (!condition) throw Error(`${innerWidth}×${innerHeight}, ${rows().length} messages: ${failure}`);
  }
  function checkFrame() {
    dialog.scrollTop = dialog.scrollHeight;
    check(dialog.scrollTop === 0 && dialog.scrollHeight <= dialog.clientHeight + 1, "Dialog scrolls");
    check(panel.scrollTop === panelTop, "Contact position changed");
    check(box(back).top >= 0 && box(back).bottom <= innerHeight, "Back left the viewport");
    check(box(messages).height > 0 && box(messages).bottom <= innerHeight + 1, "Transcript clipped");
    for (const area of [dialog, messages]) {
      check(area.scrollWidth <= area.clientWidth + 1, "Horizontal overflow");
    }
  }

  for (const count of [6, 12, 14]) {
    const bubbles = rows();
    check(bubbles.length === count, "Unexpected page");
    checkFrame();
    if (count !== 6) messages.scrollTop = messages.scrollHeight;
    await frame();
    const last = box(bubbles[bubbles.length - 1]);
    check(last.bottom <= box(messages).bottom + 1 && last.bottom > box(messages).top, "Latest message lost");
    counts.push(count);
    const earlier = messages.querySelector("button");
    if (count === 14) {
      check(!earlier, "Paging past the start");
      break;
    }
    messages.scrollTop = 0;
    await frame();
    check(earlier && box(earlier).top >= box(messages).top - 1, "Paging control clipped");
    const anchor = bubbles[0];
    const top = box(anchor).top;
    earlier.click();
    await frame();
    check(document.activeElement === messages, "Paging lost keyboard focus");
    check(anchor.isConnected && Math.abs(box(anchor).top - top) <= 1, "Paging moved the previous message");
  }
  checkFrame();
  return { width: innerWidth, height: innerHeight, counts };
})()
