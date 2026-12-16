// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { indiaDate, staffLabel } from "./workspace";
import { ensureCrmWorker } from "./browser";
import manifest from "../../../../public/crm/manifest.json";
import booking from "../../../../public/manifest.json";

it("uses the India day either side of midnight", () => {
  expect(indiaDate(new Date("2026-12-17T18:29:59Z"))).toBe("2026-12-17");
  expect(indiaDate(new Date("2026-12-17T18:30:00Z"))).toBe("2026-12-18");
});
it("normalizes only legacy display labels", () => {
  expect(["Thejas", "Tejas", "Yasmeen", "Yasmin", "Demo Tejas"].map(staffLabel)).toEqual([
    "Tejas",
    "Tejas",
    "Yasmin",
    "Yasmin",
    "Demo Tejas",
  ]);
});
it("keeps the original Booking launch and takes over from an installed root before access", async () => {
  expect(booking.start_url).toBe("/");
  expect(booking.scope).toBe("/");
  expect(manifest).toMatchObject({ id: "/crm", scope: "/crm", start_url: "/crm", display: "standalone" });
  const workers = Object.assign(new EventTarget(), {
    controller: { scriptURL: location.origin + "/sw.js" },
    register: vi.fn(),
  });
  const ready = vi.fn();
  const pending = ensureCrmWorker(workers as unknown as ServiceWorkerContainer).then(ready);
  await Promise.resolve();
  expect(workers.register).toHaveBeenCalledWith(location.origin + "/crm-worker.js", {
    scope: manifest.scope,
  });
  expect(ready).not.toHaveBeenCalled();
  workers.controller.scriptURL = location.origin + "/crm-worker.js";
  workers.dispatchEvent(new Event("controllerchange"));
  await pending;
  expect(ready).toHaveBeenCalledOnce();
});
