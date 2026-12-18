import { syncBookingStages } from "../../utils/lib/crm/refreshBookingStage";
import { SaveHandoff } from "./intake/handoff";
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
import { COUNTRIES, isCountry, readSignInPhone, type Country } from "../../utils/lib/crm/signInPhone";
import { FiChevronDown } from "react-icons/fi";
import { Button, CrmRoot, Header, MobileLayout } from "./ui";
import { ModalVisibility } from "./ui/feedback";
import s from "./workspace.module.css";
import { Skelly } from "use-skelly/react";
import { clearLearnedSpecs } from "use-skelly";

function onEventPage() {
  return /^\/crm\/event\/?$/.test(window.location.pathname);
}

type Session = {
  client: SupabaseClient;
  staff: CrmRows["crm_staff"];
  avatarUrl?: string;
  phoneEnding?: string;
  signOut: () => void;
  recheck: () => Promise<boolean>;
  listVersion: number;
  syncFailed?: boolean;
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
  const handoff = useRef<{ id: string; prompt: boolean }>();
  const mount = useRef<HTMLDivElement>(null);
  const [host] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    if (!visible) return;
    mount.current!.append(host);
    host.removeAttribute("inert");
    host.hidden = false;
    return () => {
      host.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((dialog) => dialog.close());
      host.setAttribute("inert", "");
      host.hidden = true;
      host.remove();
    };
  }, [host, visible]);
  // A sheet can also be requested while the host is detached.
  return (
    <div ref={mount}>
      {createPortal(
        <ModalVisibility.Provider value={visible}>
          <SaveHandoff.Provider value={handoff}>{children}</SaveHandoff.Provider>
        </ModalVisibility.Provider>,
        host,
      )}
    </div>
  );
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
          // Learned skeleton sizes reveal how many rows staff could see.
          clearLearnedSpecs();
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
            // Finish the Booking check before mounting readers or advancing their
            // version. A failed request leaves the last verified CRM rows intact.
            // Event details reconcile just their own inquiry before reading it.
            const syncFailed = !onEventPage() && !(await syncBookingStages(token).catch((error) => {
              if (error?.code === "42501") throw error;
              return false;
            }));
            if (attempt !== epoch) return false;
            if (storedCrmSession()?.token !== token) {
              storageChanged();
              return false;
            }
            if (refreshLists || (session?.syncFailed && !syncFailed)) listVersion++;
            const avatarUrl = [user.user_metadata?.avatar_url, user.user_metadata?.picture].find(
              (url): url is string => typeof url === "string" && url.startsWith("https://"),
            );
            session = { syncFailed, staff, client, signOut, recheck, listVersion, avatarUrl, phoneEnding: user.phone?.slice(-4) };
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
        function reconnect(event: Event) {
          // Details defer their own refresh while a rep is editing.
          if (!onEventPage()) resume(event);
        }
        function hide() {
          pageHidden = true;
          cancelCheck();
          flushSync(() => setAccess({ kind: "checking", session }));
        }
        window.addEventListener("online", reconnect);
        window.addEventListener("storage", storage);
        window.addEventListener("focus", resume);
        window.addEventListener("pagehide", hide);
        window.addEventListener("pageshow", resume);
        unsubscribe = () => {
          cancelCheck();
          subscription.unsubscribe();
          window.removeEventListener("online", reconnect);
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
          <Context.Provider value={session}>
            {session.syncFailed && (
              <p role="alert">Booking unavailable. Showing last verified stages.{" "}
                <button type="button" onClick={session.recheck}>Refresh</button>
              </p>
            )}
            {children}
          </Context.Provider>
        </PrivateTree>
      )}
      {access.kind === "login" && <Login client={access.client} />}
      {access.kind !== "ready" && access.kind !== "login" && (
        <MobileLayout header={<Header title="Blue House CRM" />}>
          {access.kind === "checking" && <Skelly preset="feed" />}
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

function LoginHeader() {
  return (
    <header className={s.brand}>
      <svg aria-hidden="true" viewBox="0 0 40 40">
        <rect width="40" height="40" rx="11" fill="var(--crm-primary)" />
        <path d="M11 19a9 9 0 0 1 18 0c-3 1.4-5.4 1.4-9 0s-6-1.4-9 0Z" fill="white" />
        <path
          d="M7.5 24Q14 20.6 20 23.5T32.5 23M9 29Q14.5 26 20 28.5T31 28.5"
          fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round"
        />
      </svg>
    </header>
  );
}

const loginErrors = {
  mobile: "Enter a valid 10-digit mobile number.", // Named per country below.
  password: "Enter your password.",
  credentials: "Check your mobile number and password.",
  connection: "Couldn’t sign in. Check your connection and try again.",
};

const COUNTRY_KEY = "crm-sign-in-country";
// Autofill may set the full number without an input event. Format again on submit.
function formatMobile(input: HTMLInputElement, country: Country) {
  const result = readSignInPhone(input.value, country);
  input.value = result.display;
  return result;
}

function Login({ client }: { client: SupabaseClient }) {
  const mobile = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const signInButton = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<keyof typeof loginErrors>();
  // India is the default. Remember a US choice on this device.
  const [country, setCountry] = useState<Country>("IN");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(COUNTRY_KEY);
      if (isCountry(saved)) setCountry(saved);
    } catch {}
  }, []);
  function chooseCountry(next: Country) {
    setCountry(next);
    try {
      localStorage.setItem(COUNTRY_KEY, next);
    } catch {}
  }
  function readMobile(input: HTMLInputElement) {
    const result = formatMobile(input, country);
    if (result.country !== country) chooseCountry(result.country);
    return result.phone;
  }
  const mobileError = error === "mobile" || error === "credentials";
  const passwordError = error === "password" || error === "credentials";
  const requestFailed = error === "credentials" || error === "connection";
  const feedback = error && (
    <p id="crm-login-error" role="alert" className={s.loginError}>
      {error === "mobile"
        ? `Enter a valid 10-digit ${country === "US" ? "US" : "Indian"} mobile number.`
        : loginErrors[error]}
    </p>
  );

  // Disabling the submit button can drop focus. Keep any field the user already chose.
  useEffect(() => {
    if (requestFailed && document.activeElement === document.body) signInButton.current?.focus();
  }, [requestFailed]);

  function clearFeedback(field: "mobile" | "password") {
    if (error === field || requestFailed) setError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !mobile.current || !password.current) return;
    const phone = readMobile(mobile.current);
    if (!phone) {
      setError("mobile");
      return mobile.current.focus();
    }
    if (!password.current.value) {
      setError("password");
      return password.current.focus();
    }
    // A second submit in the same turn must see the pending form.
    flushSync(() => {
      setVisible(false);
      setPending(true);
      setError(undefined);
    });
    try {
      const failure = await signInCrm(client, phone, password.current.value);
      if (!failure) return;
      setError(failure.status === 400 ? "credentials" : "connection");
    } catch {
      setError("connection");
    }
    setPending(false);
  }

  return (
    <main className={s.login}>
      <LoginHeader />
      <form method="post" noValidate onSubmit={submit}>
        <h1>Sign in to Blue House CRM</h1>
        <label htmlFor="crm-mobile">Mobile number</label>
        <div className={s.loginField}>
          <span className={s.prefix}>
            <span aria-hidden="true">{COUNTRIES[country].flag}</span>
            <span id="crm-prefix">{COUNTRIES[country].code}</span>
            <FiChevronDown aria-hidden />
            <select
              aria-label="Country code"
              value={country}
              disabled={pending}
              onChange={({ currentTarget }) => {
                if (!isCountry(currentTarget.value)) return;
                chooseCountry(currentTarget.value);
                clearFeedback("mobile");
              }}
            >
              {Object.entries(COUNTRIES).map(([id, { name, flag, code }]) => (
                <option key={id} value={id}>
                  {flag} {name} ({code})
                </option>
              ))}
            </select>
          </span>
          <input
            ref={mobile}
            id="crm-mobile"
            type="tel"
            name="phone"
            inputMode="numeric"
            placeholder="10-digit number"
            autoComplete="tel-national"
            required
            readOnly={pending}
            aria-invalid={mobileError}
            aria-describedby={mobileError ? "crm-prefix crm-login-error" : "crm-prefix"}
            onChange={({ currentTarget }) => {
              if (currentTarget.value.includes("+")) readMobile(currentTarget);
              clearFeedback("mobile");
            }}
            onBlur={({ currentTarget }) => readMobile(currentTarget)}
          />
        </div>
        {error === "mobile" && feedback}
        <label htmlFor="crm-password">Password</label>
        <div className={s.loginField}>
          <input
            ref={password}
            id="crm-password"
            type={visible ? "text" : "password"}
            name="password"
            placeholder="Enter password"
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            readOnly={pending}
            aria-invalid={passwordError}
            aria-describedby={passwordError ? "crm-login-error" : undefined}
            onChange={() => clearFeedback("password")}
          />
          <button
            className={s.reveal}
            type="button"
            aria-label={visible ? "Hide password" : "Show password"}
            aria-controls="crm-password"
            onClick={() => setVisible(!visible)}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" fill="none">
              <path d="M2 12Q12-4 22 12Q12 28 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              {visible && <path d="M3 3l18 18" strokeLinecap="round" />}
            </svg>
          </button>
        </div>
        {error !== "mobile" && feedback}
        <Button
          ref={signInButton}
          type="submit"
          pending={pending}
          aria-describedby={requestFailed ? "crm-login-error" : undefined}
          className={s.signIn}
        >
          Sign in
        </Button>
      </form>
    </main>
  );
}
