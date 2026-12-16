import { createClient, SupabaseClient } from "@supabase/supabase-js";

export const storageKey = "blue-house-crm-auth";
let client: SupabaseClient | undefined;

export async function ensureCrmWorker(workers: ServiceWorkerContainer) {
  const script = new URL("/crm-worker.js", location.origin).href;
  await workers.register(script, { scope: "/crm" });
  // On an upgrade the old Booking worker can still cache cross-origin reads.
  if (workers.controller && workers.controller.scriptURL !== script) {
    await new Promise<void>((resolve, reject) => {
      function finish() {
        clearTimeout(timer);
        workers.removeEventListener("controllerchange", finish);
        if (workers.controller?.scriptURL === script) resolve();
        else reject(new Error("CRM worker unavailable"));
      }
      const timer = setTimeout(finish, 8000);
      workers.addEventListener("controllerchange", finish);
    });
  }
}

export async function crmBrowser() {
  if (process.env.NODE_ENV === "production" && navigator.serviceWorker) {
    await ensureCrmWorker(navigator.serviceWorker);
  }
  return (client ??= createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { storageKey, detectSessionInUrl: false },
      global: { fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) },
    },
  ));
}
