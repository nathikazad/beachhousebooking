// Inspect the actual production Workbox routes in registration order.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import paths from "../crm-path.js";

const origin = "https://example.invalid";
const read = (path) => readFileSync(path, "utf8");
const routes = [];
const app = ["/crm", "/crm/", "/crm/events", "/crm/event", "/crm/missing"];
const booking = ["/", "/login", "/protected/logs", "/crmx"];
const assets = [
  "/crm-worker.js",
  "/crm/manifest.json",
  "/api/crm/notes",
  "/_next/data/B/crm.json",
  "/_next/data/B/crm/event.json",
  "/_next/static/chunks/pages/crm-h.js",
  "/_next/static/chunks/pages/crm/event-h.js",
];
for (const path of [...app, ...booking, ...assets]) {
  assert.equal(paths.isCrmPage(path), path === "/crm" || path.startsWith("/crm/"), path);
}
for (const page of ["login", "index", "crm", "crm/events", "crm/event"]) {
  const html = read(".next/server/pages/" + page + ".html");
  const crm = paths.isCrmPage("/" + page);
  const manifests = [...html.matchAll(/<link rel="manifest" href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(manifests, [crm ? "/crm/manifest.json" : "/manifest.json"]);
  assert.equal(html.includes("viewport-fit=cover"), crm);
}

class NetworkOnly {}
class Cached {}
const workbox = {
  clientsClaim() {},
  cleanupOutdatedCaches() {},
  NetworkOnly,
  NetworkFirst: Cached,
  CacheFirst: Cached,
  StaleWhileRevalidate: Cached,
  RangeRequestsPlugin: Cached,
  ExpirationPlugin: Cached,
  precacheAndRoute(entries) {
    assert(entries.some((entry) => entry.url === "/manifest.json"));
    for (const { url } of entries)
      assert.doesNotMatch(url, /^\/(?:_next\/static\/chunks\/pages\/)?crm(?:[./-]|$)/);
  },
  registerRoute(pattern, handler) {
    routes.push({ pattern, handler });
  },
};
function define(_, register) {
  register(workbox);
}
runInNewContext(read("public/sw.js"), {
  define,
  self: { define, origin, location: { origin }, skipWaiting() {} },
  importScripts() {},
});
for (const path of [...app, ...assets, ...booking]) {
  const url = new URL(path, origin);
  const route = routes.find(({ pattern }) =>
    typeof pattern === "function"
      ? pattern({ url })
      : typeof pattern === "string"
        ? pattern === path
        : pattern.test(url.href),
  );
  assert.equal(route?.handler instanceof NetworkOnly, !booking.includes(path), path);
}
console.log("Booking and CRM manifests, precache and runtime isolation passed");
