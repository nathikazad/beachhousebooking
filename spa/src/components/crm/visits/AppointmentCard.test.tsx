// @vitest-environment jsdom
import React from "react";
import { expect, it, vi } from "vitest";
import { render, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppointmentCard } from "./AppointmentCard";

it("shows the scheduled India day and keeps actions attached to the selected occurrence", async () => {
  const user = userEvent.setup();
  const first = {
    id: "one",
    version: 1,
    scheduled_at: "2026-12-31T18:35:00Z",
    note: null,
    scheduler: { display_name: "Thejas" },
  };
  const second = { ...first, id: "two", note: "Meet at the gate" };
  const edit = vi.fn();
  const complete = vi.fn();
  const view = render(
    <>
      {[first, second].map((plan) => (
        <AppointmentCard
          key={plan.id}
          plan={plan}
          onEdit={() => edit(plan.id)}
          onComplete={() => complete(plan.id)}
        />
      ))}
    </>,
  );
  try {
    expect(view.getAllByText("Fri, 1 Jan 2027 · 12:05 am")).toHaveLength(2);
    expect(view.getAllByText("Scheduled by Tejas")).toHaveLength(2);
    const selected = within(view.getAllByRole("article")[1]);
    expect(selected.getByText("Meet at the gate")).toBeTruthy();
    await user.click(selected.getByRole("button", { name: "Edit visit" }));
    expect(edit).toHaveBeenCalledWith("two");
    expect(complete).not.toHaveBeenCalled();
    await user.click(selected.getByRole("button", { name: "Mark complete" }));
    expect(complete).toHaveBeenCalledWith("two");
  } finally {
    view.unmount();
  }
});
