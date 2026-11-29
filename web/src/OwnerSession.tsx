import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Eye, EyeOff, KeyRound, LogIn, LogOut } from "lucide-react";
import { api, Brand, ErrorLine, jsonBody, useAction } from "./ui";
import workshopArt from "./assets/electric-engraving.webp";

type Owner = { email: string };
type Session = { owner: Owner | null };
function PasswordField({
  label,
  name,
  current = true,
}: {
  label: string;
  name: string;
  current?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="password-field">
      <label htmlFor={name}>{label}</label>
      <div>
        <input
          id={name}
          name={name}
          type={show ? "text" : "password"}
          autoComplete={current ? "current-password" : "new-password"}
          required
          minLength={current ? undefined : 6}
          maxLength={256}
        />
        <button
          type="button"
          className="reveal"
          aria-label={(show ? "Hide " : "Show ") + label.toLowerCase()}
          aria-pressed={show}
          onClick={() => setShow(!show)}
        >
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </div>
  );
}
export function SessionGate({
  children,
}: {
  children: (email: string, logout: () => Promise<void>) => ReactNode;
}) {
  const [state, setState] = useState<Session>(),
    [loadError, setLoadError] = useState("");
  const form = useAction(),
    epoch = useRef(0);
  const check = useCallback(async () => {
    const id = ++epoch.current;
    setLoadError("");
    try {
      const result = await api<Session>("/api/session");
      if (epoch.current === id) setState(result);
    } catch (e) {
      if (epoch.current === id) {
        setState(undefined);
        setLoadError((e as Error).message);
      }
    }
  }, []);
  useEffect(() => {
    void check();
    const expired = () => {
      epoch.current++;
      setState({ owner: null });
    };
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) {
        setState(undefined);
        void check();
      }
    };
    const otherTab = (e: StorageEvent) => {
      if (e.key === "cappys-signout") expired();
    };
    window.addEventListener("cappys-session-ended", expired);
    window.addEventListener("pageshow", restored);
    window.addEventListener("storage", otherTab);
    return () => {
      epoch.current++;
      window.removeEventListener("cappys-session-ended", expired);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("storage", otherTab);
    };
  }, [check]);
  if (state?.owner)
    return children(state.owner.email, async () => {
      await api("/api/session/logout", jsonBody("POST", {}));
      epoch.current++;
      setState({ owner: null });
      try {
        localStorage.setItem("cappys-signout", String(Date.now()));
      } catch {
        /* Private browsing may disable storage. */
      }
    });
  return (
    <main className="login-shell">
      <div className="login-card">
        <div className="login-art" aria-hidden="true">
          <img src={workshopArt} alt="" />
        </div>
        <div className="login-content">
          <Brand version="" />
          <h1>Shop sign-in</h1>
          {state ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                void form.run(async () => {
                  const s = await api<Session>(
                    "/api/session/login",
                    jsonBody("POST", {
                      email: fields.get("email"),
                      password: fields.get("password"),
                    }),
                  );
                  epoch.current++;
                  setState(s);
                });
              }}
            >
              <label>
                Email
                <input
                  name="email"
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  required
                />
              </label>
              <PasswordField label="Password" name="password" />
              <ErrorLine text={form.error} />
              <button className="primary" disabled={form.busy}>
                <LogIn size={17} />
                {form.busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          ) : (
            <div role="status">
              {loadError ? (
                <>
                  <ErrorLine text={loadError} />
                  <button className="subtle" onClick={() => void check()}>
                    Try again
                  </button>
                </>
              ) : (
                "Opening the shop…"
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
export function OwnerAccount({ email, logout }: { email: string; logout: () => Promise<void> }) {
  const { busy, error, run } = useAction(),
    [updated, setUpdated] = useState(false);
  return (
    <section className="panel owner-account">
      <div className="section-head">
        <h2>
          <KeyRound />
          Owner account
        </h2>
        <button className="subtle" disabled={busy} onClick={() => void run(logout)}>
          <LogOut size={16} />
          Sign out
        </button>
      </div>
      <p>{email}</p>
      <details>
        <summary>Change password</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const el = e.currentTarget,
              fields = new FormData(el);
            setUpdated(false);
            void run(async () => {
              await api(
                "/api/session/password",
                jsonBody("POST", {
                  password: fields.get("old-password"),
                  new_password: fields.get("new-password"),
                }),
              );
              el.reset();
              setUpdated(true);
            });
          }}
        >
          <input
            readOnly
            type="email"
            name="username"
            value={email}
            autoComplete="username"
            className="sr-only"
            tabIndex={-1}
            aria-label="Account email"
          />
          <PasswordField label="Current password" name="old-password" />
          <PasswordField label="New password" name="new-password" current={false} />
          <small>Use at least 6 characters.</small>
          <button className="primary" disabled={busy}>
            Save password
          </button>
        </form>
      </details>
      {updated && <p role="status">Password changed for your account.</p>}
      <ErrorLine text={error} />
    </section>
  );
}
