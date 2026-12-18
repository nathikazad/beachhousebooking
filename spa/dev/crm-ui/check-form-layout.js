// Run as a browser expression on a local CRM form after tabbing out of the field.
// jsdom can't measure a browser's native picker or line breaks.
(async () => {
  await document.fonts.ready;
  const root = [...document.querySelectorAll("dialog:modal")].at(-1) ?? document.body;
  const title = root.querySelector("header h1, header h2")?.textContent.trim();
  const form = root === document.body ? root.querySelector("form#intake") : root;
  if (!form) throw Error("Open a CRM form first");
  const laidOut = () => [...root.querySelectorAll("*")].filter((e) => e.offsetWidth);

  function visible(node) {
    if (!node) return false;
    const { width, height } = node.getBoundingClientRect();
    // Segmented controls put a transparent native radio over the visible option.
    return width > 0 && height > 0 && node.checkVisibility({
      visibilityProperty: true,
      opacityProperty: !node.matches("input[type=radio]"),
    });
  }

  function requiredControls(fail) {
    const inputs = [];
    const radios = [];
    function requireFields(scope, type, names, group) {
      const fields = [...scope.querySelectorAll(`input[type=${type}]`)].filter(
        (input) => !group || input.closest("fieldset")?.querySelector("legend")?.textContent.trim() === group
      );
      if (fields.length > names.length) fail(`Unexpected extra controls in ${group ?? type}`);
      for (const name of names) {
        const description = [scope.getAttribute("aria-label"), group, name].filter(Boolean).join(" · ");
        const field = fields.find((input) => input.labels[0]?.textContent.trim() === name);
        if (!field) {
          fail(`Missing ${description}`);
          continue;
        }
        const label = field.labels[0];
        if (!visible(field) || !visible(label) || !visible(label.querySelector("span"))) {
          fail(`Hidden ${description}`);
          continue;
        }
        if (type === "radio") radios.push(field);
        else inputs.push(field);
      }
    }

    function reminder(scope) {
      requireFields(scope, "date", ["Reminder date"]);
      requireFields(scope, "time", ["Time (IST)"]);
      requireFields(scope, "radio", ["Call", "Send quote", "Visit", "Other"], "What happens next?");
      requireFields(scope, "radio", ["Today", "Tomorrow", "Pick date"], "When?");
    }

    const answers = ["Yes", "No", "Unsure"];
    switch (title) {
      case "Primary contact":
      case "Event contacts":
        requireFields(form, "date", ["Date received"]);
        requireFields(form, "radio", ["Call", "WhatsApp", "Walk-in", "Other"], "How did they contact us?");
        break;
      case "Edit inquiry details":
        requireFields(form, "date", ["Date received"]);
        if (!visible(form.querySelector('select[name="channel"]'))) fail("Missing or hidden Channel");
        break;
      case "Add function":
      case "Edit function": {
        const dates = form.querySelectorAll('button[aria-label="Date"][aria-haspopup="dialog"]');
        if (dates.length !== 1 || !visible(dates[0])) fail("Missing or hidden function date");
        const exact = dates[0]?.dataset.dateStatus === "exact";
        requireFields(form, "time", exact ? ["Start time (IST)", "End time (IST)"] : []);
        for (const service of ["DJ", "Kitchen", "Valet parking", "Beach setup", "Overnight stay"]) {
          requireFields(form, "radio", answers, service);
        }
        break;
      }
      case "Function date":
        requireFields(form, "radio", ["Exact date", "Month only", "Not decided"], "Date status");
        break;
      case "New reminder":
      case "Edit reminder":
        if (!form.querySelector('textarea[aria-label="Task"]') ||
            !form.querySelector('button[aria-label^="Choose date"]') ||
            !form.querySelector('button[aria-label^="Choose time"]')) fail("Missing task or schedule");
        break;
      case "Reopen inquiry?":
      case "Reopen event":
        reminder(form);
        break;
      case "Schedule a visit":
        requireFields(form, "date", ["Planned date"]);
        requireFields(form, "time", ["Planned time"]);
        break;
      default:
        throw Error("Open a supported CRM form first");
    }
    return { inputs, radios };
  }

  const failures = [];
  function check(scale) {
    const fail = (message) => failures.push(`${scale}×: ${message}`);
    const { inputs, radios } = requiredControls(fail);
    if (document.documentElement.scrollWidth > innerWidth) fail("Page overflow");
    for (const node of [root, ...laidOut()]) {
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
      if (parseFloat(getComputedStyle(input).fontSize) < 16 * scale) {
        fail(scale === 1 ? `${label} text too small` : `${label} font simulation below ${16 * scale}px`);
      }
    }

    function checkWords(label) {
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
    for (const radio of radios) {
      const label = radio.labels[0];
      if (radio.offsetWidth < 44 || radio.offsetHeight < 44) fail(`${label.innerText} target too small`);
      checkWords(label);
    }
    if (title === "Function date") {
      for (const label of root.querySelectorAll("header, strong, button[aria-pressed]")) checkWords(label);
      for (const option of root.querySelectorAll("button[aria-pressed]")) {
        if (option.offsetWidth < 44 || option.offsetHeight < 44) fail(`${option.innerText} target too small`);
      }
    }
    if (title === "Add function" || title === "Edit function") {
      for (const field of root.querySelectorAll('input[list], input[inputmode="numeric"]')) {
        if (field.labels[0]) checkWords(field.labels[0]);
      }
      checkWords(root.querySelector("button[data-date-status]"));
    }
    return { inputs: inputs.length, radios: radios.length };
  }

  const counts = check(1);
  const sizes = laidOut().map((node) => {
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
  return { width: innerWidth, height: innerHeight, ...counts };
})();
