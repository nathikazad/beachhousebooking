import React, {
  createContext,
  FormEvent,
  ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { crmBrowser, signInCrm, signOutCrm, storageKey, storedCrmSession } from "../../utils/lib/crm/browser";
import { getCurrentStaff } from "../../utils/lib/crm/reads";
import type { CrmRows } from "../../utils/lib/crm/database.types";
import { toIndianAuthPhone } from "../../utils/lib/indianPhone";
import { Button, CrmRoot, Header, MobileLayout, TextField } from "./ui";
import s from "./workspace.module.css";

type Session = {
  client: SupabaseClient;
  staff: CrmRows["crm_staff"];
  signOut: () => void;
  recheck: () => Promise<boolean>;
  listVersion: number;
};
const Context = createContext<Session | null>(null);
export function useCrmSession() {
  const session = useContext(Context);
  if (!session) throw new Error("CRM requires staff access");
  return session;
}

type Access =
  | { kind: "checking"; session?: Session }
  | { kind: "unavailable" }
  | { kind: "login"; client: SupabaseClient }
  | ({ kind: "denied" } & Pick<Session, "signOut" | "recheck">)
  | ({ kind: "failed"; session?: Session } & Pick<Session, "signOut" | "recheck">)
  | { kind: "ready"; session: Session };

// Keep React state and the original form elements together. A native modal
// lives in the top layer, so hiding a parent alone would leave it interactive.
function PrivateTree({ visible, children }: { visible: boolean; children: ReactNode }) {
  const mount = useRef<HTMLDivElement>(null);
  const [host] = useState(() => document.createElement("div"));
  const dialogs = useRef<HTMLDialogElement[]>([]);
  useLayoutEffect(() => {
    if (!visible) return;
    mount.current!.append(host);
    host.removeAttribute("inert");
    host.hidden = false;
    for (const dialog of dialogs.current) {
      if (dialog.isConnected) dialog.showModal();
    }
    dialogs.current = [];
    return () => {
      dialogs.current = Array.from(host.querySelectorAll<HTMLDialogElement>("dialog[open]"));
      for (const dialog of dialogs.current) dialog.close();
      host.setAttribute("inert", "");
      host.hidden = true;
      host.remove();
    };
  }, [host, visible]);
  return <div ref={mount}>{createPortal(children, host)}</div>;
}

export default function CrmApp({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<Access>({ kind: "checking" });
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    crmBrowser()
      .then((client) => {
        if (disposed) return;
        let epoch = 0;
        let session: Session | undefined;
        let listVersion = 0;
        let refreshLists = false;
        let pageHidden = false;
        let timer: ReturnType<typeof setTimeout>;

        function cancelCheck() {
          clearTimeout(timer);
          epoch++;
        }
        function signedOut() {
          cancelCheck();
          refreshLists = false;
          session = undefined;
          setAccess({ kind: "login", client });
        }
        function signOut() {
          if (disposed) return;
          flushSync(signedOut);
          signOutCrm(client);
          if (location.pathname.startsWith("/crm/")) location.replace("/crm");
        }
        function forgetOtherUser(id?: string) {
          if (session && session.staff.auth_user_id !== id) {
            session = undefined;
            setAccess({ kind: "checking" });
          }
        }
        function denied() {
          session = undefined;
          setAccess({ kind: "denied", signOut, recheck });
          return false;
        }
        async function recheck(): Promise<boolean> {
          if (disposed || pageHidden) return false;
          cancelCheck();
          const attempt = epoch;
          if (session) setAccess({ kind: "checking", session });
          try {
            const { data, error } = await client.auth.getSession();
            if (attempt !== epoch) return false;
            if (error) throw error;
            if (!data.session) {
              signedOut();
              return false;
            }
            const { access_token: token, user: owner } = data.session;
            forgetOtherUser(owner.id);
            const {
              data: { user },
              error: invalid,
            } = await client.auth.getUser(token);
            if (attempt !== epoch) return false;
            if (invalid) throw invalid;
            if (!user || user.is_anonymous || user.id !== owner.id) return denied();
            const staff = await getCurrentStaff(client);
            if (attempt !== epoch) return false;
            // A storage event from another tab may still be queued.
            if (storedCrmSession()?.token !== token) {
              storageChanged();
              return false;
            }
            if (!staff?.active || staff.auth_user_id !== user.id) return denied();
            if (refreshLists) listVersion++;
            session = { staff, client, signOut, recheck, listVersion };
            setAccess({ kind: "ready", session });
            return true;
          } catch (error) {
            if (attempt !== epoch) return false;
            const failure = error as { status?: number; code?: string } | null;
            if (failure?.status === 401 || failure?.status === 403 || failure?.code === "42501") {
              return denied();
            }
            setAccess({ kind: "failed", session, signOut, recheck });
            return false;
          } finally {
            // A token refresh may supersede a focus check. Carry its list
            // refresh through to the replacement check, never to a retry.
            if (attempt === epoch) refreshLists = false;
          }
        }
        function schedule() {
          cancelCheck();
          // Supabase holds its auth lock while notifying subscribers.
          timer = setTimeout(recheck, 0);
        }
        const {
          data: { subscription },
        } = client.auth.onAuthStateChange((event, next) => {
          if (disposed) return;
          if (event === "SIGNED_OUT") return flushSync(signedOut);
          if (session && session.staff.auth_user_id !== next?.user.id) {
            flushSync(() => forgetOtherUser(next?.user.id));
          }
          schedule();
        });
        function storageChanged(value = localStorage.getItem(storageKey)) {
          const next = storedCrmSession(value);
          if (!next) return signedOut();
          forgetOtherUser(next.userId);
          setAccess({ kind: "checking", session });
          schedule();
        }
        function storage(event: StorageEvent) {
          if (event.key === storageKey || event.key === null) {
            flushSync(() => storageChanged(event.newValue));
          }
        }
        function resume(event: Event) {
          if (event.type === "pageshow") pageHidden = false;
          if (pageHidden) return;
          refreshLists = true;
          schedule();
        }
        function hide() {
          pageHidden = true;
          cancelCheck();
          flushSync(() => setAccess({ kind: "checking", session }));
        }
        window.addEventListener("storage", storage);
        window.addEventListener("focus", resume);
        window.addEventListener("pagehide", hide);
        window.addEventListener("pageshow", resume);
        unsubscribe = () => {
          cancelCheck();
          subscription.unsubscribe();
          window.removeEventListener("storage", storage);
          window.removeEventListener("focus", resume);
          window.removeEventListener("pagehide", hide);
          window.removeEventListener("pageshow", resume);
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

  const session = "session" in access && access.session;
  return (
    <CrmRoot>
      {session && (
        <PrivateTree
          key={session.staff.auth_user_id + ":" + session.staff.id}
          visible={access.kind === "ready"}
        >
          <Context.Provider value={session}>{children}</Context.Provider>
        </PrivateTree>
      )}
      {access.kind !== "ready" && (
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
      const error = await signInCrm(client, phone, String(form.get("password")));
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
