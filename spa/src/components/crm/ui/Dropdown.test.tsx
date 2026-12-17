// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dropdown } from "./Dropdown";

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
