import React, { createContext, FormEvent, ReactNode, useContext, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { crmBrowser, storageKey } from "../../utils/lib/crm/browser";
import { getCurrentStaff } from "../../utils/lib/crm/reads";
import type { CrmRows } from "../../utils/lib/crm/database.types";
import { toIndianAuthPhone } from "../../utils/lib/indianPhone";
import { Button, CrmRoot, Header, MobileLayout, TextField } from "./ui";
import s from "./workspace.module.css";

type Session = {
  client: SupabaseClient;
  staff: CrmRows["crm_staff"];
  signOut: () => void;
  recheck: () => void;
};
const Context = createContext<Session | null>(null);
export function useCrmSession() {
  const session = useContext(Context);
  if (!session) throw new Error("CRM requires staff access");
  return session;
}

type Access =
  | { kind: "checking" | "unavailable" }
  | { kind: "login"; client: SupabaseClient }
  | { kind: "denied" | "failed"; signOut: () => void; recheck: () => void }
  | { kind: "ready"; session: Session };

export default function CrmApp({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<Access>({ kind: "checking" });
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    crmBrowser()
      .then((client) => {
        if (disposed) return;
        let epoch = 0;
        let leaving = false;
        let timer: ReturnType<typeof setTimeout>;
        function signedOut() {
          epoch++;
          clearTimeout(timer);
          setAccess({ kind: "login", client });
        }
        async function signOut() {
          if (leaving) return;
          leaving = true;
          epoch++;
          clearTimeout(timer);
          setAccess({ kind: "checking" });
          try {
            const { error } = await client.auth.signOut({ scope: "local" });
            if (error) throw error;
          } catch {
            // Supabase keeps local credentials if revocation fails offline.
            localStorage.removeItem(storageKey);
          } finally {
            location.replace("/crm");
          }
        }
        async function recheck() {
          if (disposed || leaving) return;
          const attempt = ++epoch;
          try {
            const { data, error } = await client.auth.getSession();
            if (attempt !== epoch) return;
            if (error) throw error;
            if (!data.session) return signedOut();
            const {
              data: { user },
              error: invalid,
            } = await client.auth.getUser(data.session.access_token);
            if (attempt !== epoch) return;
            if (invalid || !user) throw invalid;
            const staff = await getCurrentStaff(client);
            if (attempt !== epoch) return;
            if (!staff?.active || staff.auth_user_id !== user.id || user.is_anonymous) {
              setAccess({ kind: "denied", signOut, recheck });
              return;
            }
            setAccess({ kind: "ready", session: { staff, client, signOut, recheck } });
          } catch {
            if (attempt === epoch) setAccess({ kind: "failed", signOut, recheck });
          }
        }
        function schedule() {
          epoch++;
          clearTimeout(timer);
          // Supabase holds its auth lock while notifying subscribers.
          timer = setTimeout(recheck, 0);
        }
        const {
          data: { subscription },
        } = client.auth.onAuthStateChange((event, session) => {
          if (leaving || disposed) return;
          if (event === "SIGNED_OUT") return signedOut();
          setAccess((previous) =>
            previous.kind === "ready" && previous.session.staff.auth_user_id !== session?.user.id
              ? { kind: "checking" }
              : previous,
          );
          schedule();
        });
        function storage(event: StorageEvent) {
          if (event.key === storageKey || event.key === null) {
            if (!event.newValue) signedOut();
            else schedule();
          }
        }
        function hide() {
          epoch++;
          clearTimeout(timer);
          setAccess({ kind: "checking" });
        }
        window.addEventListener("storage", storage);
        window.addEventListener("focus", schedule);
        window.addEventListener("pagehide", hide);
        window.addEventListener("pageshow", schedule);
        unsubscribe = () => {
          epoch++;
          clearTimeout(timer);
          subscription.unsubscribe();
          window.removeEventListener("storage", storage);
          window.removeEventListener("focus", schedule);
          window.removeEventListener("pagehide", hide);
          window.removeEventListener("pageshow", schedule);
        };
      })
      .catch(() => {
        if (!disposed) setAccess({ kind: "unavailable" });
      });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  return (
    <CrmRoot>
      {access.kind === "ready" ? (
        <Context.Provider key={access.session.staff.id} value={access.session}>
          {children}
        </Context.Provider>
      ) : (
        <MobileLayout header={<Header title="Blue House CRM" />}>
          {access.kind === "checking" && <p role="status">Checking staff access…</p>}
          {access.kind === "login" && <Login client={access.client} />}
          {access.kind === "unavailable" && (
            <>
              <p role="alert">Can’t open CRM. Check your connection and reload.</p>
              <Button onClick={() => location.reload()}>Reload</Button>
            </>
          )}
          {(access.kind === "failed" || access.kind === "denied") && (
            <>
              <p role="alert">
                {access.kind === "denied"
                  ? "This account isn’t approved for CRM. Ask your manager for access."
                  : "Couldn’t verify staff access. Check your connection."}
              </p>
              <Button onClick={access.recheck}>Try again</Button>
              <Button tone="secondary" onClick={access.signOut}>
                Sign out
              </Button>
            </>
          )}
        </MobileLayout>
      )}
    </CrmRoot>
  );
}

function Login({ client }: { client: SupabaseClient }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const phone = toIndianAuthPhone(String(form.get("phone")));
    if (!phone) return setError("Enter a valid 10-digit Indian mobile number.");
    setPending(true);
    setError("");
    try {
      const { error } = await client.auth.signInWithPassword({
        phone,
        password: String(form.get("password")),
      });
      if (!error) return;
      if (error.status === 400) setError("Check your mobile number and password.");
      else throw error;
    } catch {
      setError("Couldn’t sign in. Check your connection and try again.");
    }
    setPending(false);
  }
  return (
    <form className={s.form} onSubmit={submit}>
      <p className={s.muted}>Sign in with your staff account.</p>
      <TextField
        label="Mobile number"
        type="tel"
        name="phone"
        inputMode="numeric"
        placeholder="10-digit number"
        autoComplete="tel-national"
        required
      />
      <TextField label="Password" type="password" name="password" autoComplete="current-password" required />
      {error && <p role="alert">{error}</p>}
      <Button type="submit" pending={pending}>
        Sign in
      </Button>
    </form>
  );
}
