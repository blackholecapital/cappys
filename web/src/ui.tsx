import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, Search, Zap } from "lucide-react";
import type { Customer } from "../../shared/model";

export function money(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}
export function dateText(source?: string | null, withTime = false) {
  if (!source) return "—";
  const date = new Date(
    source.length === 10
      ? source + "T12:00:00"
      : source.includes("T")
        ? source
        : source.replace(" ", "T") + "Z",
  );
  return Number.isNaN(date.valueOf())
    ? "—"
    : date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
      });
}
export const human = (s: string) =>
  ({
    not_configured: "No recurring plan",
    setup_pending: "Awaiting authorization",
    auto_pay: "Autopay",
    pending: "Pending",
    new: "New",
    booked: "Booked",
    done: "Closed",
  })[s] || s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
export const jsonBody = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data),
});
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { cache: "no-store", ...init });
  if (r.status === 401 && path !== "/api/session/login")
    window.dispatchEvent(new Event("cappys-session-ended"));
  const data = await r.json().catch(() => null);
  if (!r.ok || data === null)
    throw new Error(data?.error || "The workspace is unavailable. Reopen it or try again.");
  return data;
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The request failed. Try again.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function ErrorLine({ text }: { text: string }) {
  return text ? (
    <p role="alert" className="error-line">
      {text}
    </p>
  ) : null;
}
export function Modal({
  title,
  close,
  children,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialog-head">
        <h2 id="dialog-title">{title}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close dialog"
          disabled={busy}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function CustomerSelect({
  customers,
  id,
  setId,
  optional = false,
}: {
  customers: Customer[];
  id: string;
  setId: (id: string) => void;
  optional?: boolean;
}) {
  return (
    <label>
      Customer
      <select
        aria-label="Customer"
        required={!optional}
        value={id}
        onChange={(e) => setId(e.target.value)}
      >
        <option value="">{optional ? "Choose later" : "Choose a customer"}</option>
        {customers.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function SearchBox({
  value,
  setValue,
  label,
}: {
  value: string;
  setValue: (v: string) => void;
  label: string;
}) {
  return (
    <label className="search-box">
      <Search size={18} />
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </label>
  );
}
export function Brand({ version }: { version: string }) {
  return version ? (
    <img
      className="original-mark"
      src={"/api/media/logo?v=" + encodeURIComponent(version)}
      alt="Cappy’s Electrical"
    />
  ) : (
    <span className="brand-mark">
      <span className="brand-name">Cappy’s</span>
      <span className="brand-sub">
        <i /> Electrical <i />
      </span>
    </span>
  );
}
export function ShopBadge() {
  return (
    <span className="shop-badge" aria-hidden="true">
      <Zap size={25} fill="currentColor" />
    </span>
  );
}
export function Status({ value }: { value: string }) {
  return <span className={"status " + value}>{human(value)}</span>;
}
export type Saved = (message: string) => void;
