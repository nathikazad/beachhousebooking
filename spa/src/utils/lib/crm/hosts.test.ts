import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { appUrl, bookingHost, crmHost, otherAppUrl } from "../../../../crm-path";

type Route = { src: string; has?: { type: string; value: string }[]; status?: number; headers?: Record<string, string>; dest?: string };
const { routes } = JSON.parse(readFileSync(join(__dirname, "../../../../../vercel.json"), "utf8")) as { routes: Route[] };

// The first matching route wins, as on Vercel: src is anchored, matched
// against the path only and case-insensitive.
function route(host: string, path: string) {
  for (const r of routes) {
    if (r.has?.some((c) => c.type !== "host" || c.value !== host)) continue;
    const match = new RegExp("^" + r.src + "$", "i").exec(path);
    if (!match) continue;
    const fill = (s: string) => s.replace(/\$(\d)/g, (_, n) => match[Number(n)] ?? "");
    return r.status ? `${r.status} ${fill(r.headers!.Location)}` : "serve";
  }
  return "none";
}

it("opens CRM at the root of its own host and serves only CRM there", () => {
  expect(route(crmHost, "/")).toBe("308 /crm");
  for (const path of [
    "/crm",
    "/crm/events",
    "/crm/event",
    "/crm/manifest.json",
    "/crm/app-icon-192.png",
    "/crm-worker.js",
    "/api/crm/events",
    "/_next/static/chunks/pages/crm-abc.js",
    "/_next/data/build/crm/events.json",
  ]) {
    expect(route(crmHost, path), path).toBe("serve");
  }
  for (const path of ["/protected/booking/5", "/login", "/manifest.json", "/sw.js", "/api/booking", "/crmx", "/crm-worker.json"]) {
    expect(route(crmHost, path), path).toBe(`308 https://${bookingHost}${path}`);
  }
});

it("sends CRM pages on the Booking host to the CRM host and keeps Booking itself", () => {
  for (const path of ["/crm", "/crm/", "/crm/event", "/crm/manifest.json"]) {
    expect(route(bookingHost, path), path).toBe(`308 https://${crmHost}${path}`);
  }
  // Old CRM installs keep their worker updates and in-flight commands working.
  for (const path of ["/", "/login", "/protected/booking/5", "/crm-worker.js", "/api/crm/events", "/manifest.json"]) {
    expect(route(bookingHost, path), path).toBe("serve");
  }
});

it("serves both apps from one origin on previews", () => {
  for (const path of ["/", "/crm", "/crm/event", "/protected/booking/5"]) {
    expect(route("beachhousebooking-hr-git-x-bluehouse.vercel.app", path), path).toBe("serve");
  }
});

it("gives each path the absolute address of the app that owns it", () => {
  const crm = new URL(`https://${crmHost}/crm/event`);
  const booking = new URL(`https://${bookingHost}/protected/booking/7`);
  expect(appUrl("/protected/booking/7", crm)).toBe(`https://${bookingHost}/protected/booking/7`);
  expect(appUrl("/crm/event?id=a&from=today", booking)).toBe(`https://${crmHost}/crm/event?id=a&from=today`);
  expect(appUrl("/crm?x=/protected", crm)).toBe(`https://${crmHost}/crm?x=/protected`);
  expect(appUrl("/protected/booking/7?from=/crm", booking)).toBe(`https://${bookingHost}/protected/booking/7?from=/crm`);
  // Vercel matches /CRM as CRM, so the guard must too or the two would loop.
  expect(appUrl("/CRM/Event", booking)).toBe(`https://${crmHost}/CRM/Event`);
  expect(route(bookingHost, "/CRM/Event")).toBe(`308 https://${crmHost}/CRM/Event`);
  expect(route(crmHost, "/CRM/Event")).toBe("serve");
  // Local dev and previews keep both apps on the current origin.
  for (const here of ["http://127.0.0.1:3104/crm", "https://beachhousebooking-hr-git-x-bluehouse.vercel.app/"]) {
    const origin = new URL(here).origin;
    expect(appUrl("/protected/booking/7", new URL(here))).toBe(origin + "/protected/booking/7");
    expect(appUrl("/crm/events", new URL(here))).toBe(origin + "/crm/events");
  }
});

it("sends a page shown in the wrong installed app to its own address", () => {
  const booking = new URL(`https://${bookingHost}/protected/booking/5`);
  const crm = new URL(`https://${crmHost}/crm`);
  // Back over an old /crm entry, or a stray Next link, inside the Booking app.
  expect(otherAppUrl("/crm/event?id=a&from=today", booking)).toBe(`https://${crmHost}/crm/event?id=a&from=today`);
  expect(otherAppUrl("/protected/booking/5", crm)).toBe(`https://${bookingHost}/protected/booking/5`);
  expect(otherAppUrl("/crm/events", crm)).toBeNull();
  expect(otherAppUrl("/protected/booking/5?from=/crm", booking)).toBeNull();
  // Locally both apps share one origin, so nothing ever leaves.
  expect(otherAppUrl("/crm", new URL("http://127.0.0.1:3104/"))).toBeNull();
});
