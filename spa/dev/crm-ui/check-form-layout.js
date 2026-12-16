// Run as a browser expression on a local CRM form after tabbing out of the field.
// jsdom can't measure a browser's native picker or line breaks.
(async () => {
  await document.fonts.ready;
  const root = [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.body;
  const visible = (selector) => [...root.querySelectorAll(selector)].filter((e) => e.offsetWidth);
  const inputs = visible("input[type=date], input[type=time]");
  const radios = visible("input[type=radio]");
  if (!inputs.length && !radios.length) throw Error("Open a CRM form first");

  const failures = [];
  function check(scale) {
    const fail = (message) => failures.push(`${scale}×: ${message}`);
    if (document.documentElement.scrollWidth > innerWidth) fail("Page overflow");
    for (const node of [root, ...visible("*")]) {
      // Visible content may use a parent's padding (e.g. the sheet close button).
      if (getComputedStyle(node).overflowX === "visible" || node.matches("input, textarea, select")) continue;
      if (node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 1) {
        fail(`Horizontal overflow in ${node.tagName}.${node.className}`);
      }
    }

    for (const input of inputs) {
      // scrollWidth doesn't include clipped segments of the native editor.
      const probe = input.cloneNode();
      probe.removeAttribute("id");
      probe.removeAttribute("name");
      // An unconstrained date reserves six year digits even for a four-digit year.
      if (input.type === "date" && input.value.split("-")[0].length <= 4) probe.max = "9999-12-31";
      probe.style.cssText += ";position:fixed;visibility:hidden;flex:none;width:auto;max-width:none";
      input.after(probe);
      const needed = probe.offsetWidth;
      probe.remove();
      const label = input.labels[0].innerText;
      if (input.clientWidth < needed) fail(`${label} needs ${needed}px, got ${input.clientWidth}px`);
      if (parseFloat(getComputedStyle(input).fontSize) < 16 * scale) fail(`${label} text too small`);
    }

    for (const radio of radios) {
      const label = radio.labels[0];
      if (radio.offsetWidth < 44 || radio.offsetHeight < 44) fail(`${label.innerText} target too small`);
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const word of node.data.matchAll(/\S+/g)) {
          const range = new Range();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (range.getClientRects().length > 1) fail(`${word[0]} split across lines`);
        }
      }
    }
  }

  check(1);
  const sizes = visible("*").map((node) => {
    const style = getComputedStyle(node);
    return [node, node.style.cssText, parseFloat(style.fontSize), parseFloat(style.lineHeight)];
  });
  try {
    for (const scale of [1.5, 2]) {
      for (const [node, , font, line] of sizes) {
        node.style.setProperty("font-size", scale * font + "px", "important");
        if (line) node.style.setProperty("line-height", scale * line + "px", "important");
      }
      check(scale);
    }
  } finally {
    for (const [node, css] of sizes) node.style.cssText = css;
  }
  if (failures.length) throw Error([...new Set(failures)].join("\n"));
  return { width: innerWidth, height: innerHeight, inputs: inputs.length, radios: radios.length };
})();
