// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dropdown } from "./Dropdown";
import { ModalVisibility } from "./feedback";

afterEach(cleanup);

it("reveals the active option on resize without undoing a touch scroll", () => {
  render(
    <Dropdown
      label="Choice"
      placeholder="Choose"
      options={["One", "Two", "Three"]}
      value={null}
      onChange={vi.fn()}
    />,
  );
  const button = screen.getByRole("combobox");
  fireEvent.click(button);
  const menu = screen.getByRole("listbox");
  const last = screen.getByRole("option", { name: "Three" });
  Object.defineProperties(last, { offsetTop: { value: 88 }, offsetHeight: { value: 44 } });
  Object.defineProperty(menu, "clientHeight", { get: () => Math.min(132, parseFloat(menu.style.maxHeight)) });
  fireEvent.keyDown(button, { key: "End" });
  expect(menu.scrollTop).toBe(0);
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
    top: 70,
    bottom: window.innerHeight - 80,
  } as DOMRect);
  fireEvent(window, new Event("resize"));
  expect(menu.scrollTop + menu.clientHeight).toBe(132);
  menu.scrollTop = 0;
  fireEvent.scroll(menu);
  expect(menu.scrollTop).toBe(0);
});

it.each(["selected", "highlighted"])(
  "reveals a %s option when staff access returns without a viewport resize",
  (mode) => {
    const onChange = vi.fn();
    const picker = (visible: boolean) => (
      <ModalVisibility.Provider value={visible}>
        <Dropdown
          label="Source"
          placeholder="Choose"
          options={["Google", "Referral", "Other"]}
          value={mode === "selected" ? "Other" : "Google"}
          onChange={onChange}
        />
      </ModalVisibility.Provider>
    );
    const view = render(picker(true));
    const button = screen.getByRole("combobox");
    fireEvent.click(button);
    const list = screen.getByRole("listbox");
    const last = screen.getByRole("option", { name: "Other" });
    Object.defineProperties(last, { offsetTop: { value: 88 }, offsetHeight: { value: 44 } });
    Object.defineProperty(list, "clientHeight", { value: 88 });
    if (mode === "highlighted") fireEvent.keyDown(button, { key: "End" });
    expect(button.getAttribute("aria-activedescendant")).toBe(last.id);
    view.rerender(picker(false));
    // Removing the private tree from the document resets native scroll offsets.
    list.scrollTop = 0;
    view.rerender(picker(true));
    expect(list.scrollTop).toBe(44);
    expect(button.getAttribute("aria-activedescendant")).toBe(last.id);
    expect(onChange).not.toHaveBeenCalled();
    list.scrollTop = 0;
    view.rerender(picker(true));
    expect(list.scrollTop).toBe(0);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  },
);
