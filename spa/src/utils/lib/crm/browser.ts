import { AuthRetryableFetchError, createClient, SupabaseClient } from "@supabase/supabase-js";

export const storageKey = "blue-house-crm-auth";
let client: SupabaseClient | undefined;

// A refresh can finish in any tab after sign-out, even after another login.
// Let the SDK rotate only the credentials it read. Only an explicit password
// login below can create a session when the key is empty.
let lastRead: string | null = null;
let signingIn = false;
const storage = {
  getItem(key: string) {
    const value = localStorage.getItem(key);
    if (key === storageKey) lastRead = value;
    return value;
  },
  setItem(key: string, value: string) {
    if (key === storageKey) {
      if (signingIn) return;
      if (!lastRead || localStorage.getItem(key) !== lastRead) {
        // Stop the SDK from broadcasting or returning the stale token. A
        // permanent auth error would also remove the replacement session.
        throw new AuthRetryableFetchError("CRM session changed", 0);
      }
    }
    localStorage.setItem(key, value);
  },
  removeItem(key: string) {
    if (key === storageKey && (signingIn || localStorage.getItem(key) !== lastRead)) return;
    localStorage.removeItem(key);
    if (key === storageKey) lastRead = null;
  },
};

export async function signInCrm(client: SupabaseClient, phone: string, password: string) {
  if (signingIn || localStorage.getItem(storageKey)) throw new Error("CRM session changed");
  signingIn = true;
  try {
    const { data, error } = await client.auth.signInWithPassword({ phone, password });
    if (error) return error;
    if (!data.session || localStorage.getItem(storageKey)) throw new Error("CRM session changed");
    localStorage.setItem(storageKey, JSON.stringify(data.session));
    return null;
  } finally {
    signingIn = false;
  }
}

export function storedCrmSession(value = localStorage.getItem(storageKey)) {
  try {
    const session = value && JSON.parse(value);
    if (typeof session?.access_token === "string" && typeof session.user?.id === "string") {
      return { token: session.access_token as string, userId: session.user.id as string };
    }
  } catch {
    // Malformed credentials cannot identify an account.
  }
  return null;
}

export function signOutCrm(client: SupabaseClient) {
  const session = storedCrmSession();
  lastRead = null;
  // Removing the shared CRM key also notifies other tabs via storage events.
  localStorage.removeItem(storageKey);
  localStorage.removeItem(storageKey + "-code-verifier");
  if (session) {
    // auth.signOut() would read storage again and wait on the refresh lock.
    void client.auth.admin.signOut(session.token, "local").catch(() => {});
  }
}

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
      auth: { storageKey, storage, detectSessionInUrl: false },
      global: {
        fetch: (url, init) =>
          fetch(url, { ...init, cache: "no-store", keepalive: String(url).endsWith("/logout?scope=local") }),
      },
    },
  ));
}
