import { PayMeSettings } from "./PayMeSettings";
import PayMeGuest from "./PayMeGuest";
import { BusinessCustomerForm, ItemInvoiceForm } from "./BusinessForms";
import type { Engine } from "../../shared/business";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookUser,
  CalendarCheck,
  CalendarDays,
  Check,
  CheckCheck,
  ClipboardList,
  FilePenLine,
  Gauge,
  Headphones,
  MessageSquare,
  PhoneIncoming,
  Plus,
  ReceiptText,
  RefreshCw,
  Settings2,
  Upload,
  UserRoundPlus,
  X,
  Zap,
} from "lucide-react";
import {
  type Billing,
  type Connections,
  type Customer,
  type Estimate,
  type Invoice,
  type Metrics,
  type Reception,
  type Settings,
} from "../../shared/model";
import { api, Brand, dateText, ErrorLine, jsonBody, money, useAction } from "./ui";
import { SessionGate, OwnerAccount } from "./OwnerSession";
import Instruments from "./Instruments";
import { Customers, CustomerRecord } from "./Customers";
import BillingPage from "./Billing";
import Assistant from "./Assistant";
import SettingsPage from "./SettingsPage";
import ImportDialog from "./ImportDialog";
import { AppointmentForm, EstimateForm, Receipt, ScheduleForm, type Editor } from "./Forms";

const navigation = [
  { id: "home", label: "Home", Icon: Gauge },
  { id: "customers", label: "Customers", Icon: BookUser },
  { id: "billing", label: "Billing", Icon: ReceiptText },
  { id: "assistant", label: "Assistant", Icon: Headphones },
] as const;
const pages = {
  home: "The Electric Ledger",
  customers: "Customer book",
  billing: "Billing",
  assistant: "Cappy’s assistant",
  settings: "Workspace settings",
};
type View = keyof typeof pages;
const route = () => {
  const [key, ...parts] = window.location.hash.slice(1).split("/");
  const id = parts.join("/");
  return {
    view: (Object.hasOwn(pages, key) ? key : "home") as View,
    id: id || "",
  };
};
type Data = {
  engine: Engine;
  metrics: Metrics;
  customers: Customer[];
  settings: Settings;
  connections: Connections;
  brand_version: string;
  estimates: Estimate[];
  bills: Billing[];
  invoices: Invoice[];
  reception: Reception[];
};
async function allCustomers() {
  const customers: Customer[] = [];
  let next: string | null = null;
  do {
    const page: { customers: Customer[]; next: string | null } = await api(
      "/api/customers" + (next ? "?after=" + encodeURIComponent(next) : ""),
    );
    customers.push(...page.customers);
    next = page.next;
  } while (next);
  return customers.sort((a, b) => a.name.localeCompare(b.name));
}
function Desk({
  data,
  edit,
  refresh,
}: {
  data: Data;
  edit: (e: Editor) => void;
  refresh: () => void;
}) {
  const [tab, setTab] = useState<"review" | "visits">("review"),
    { busy, error, run } = useAction();
  const items = data.reception.filter((r) => r.status === (tab === "visits" ? "booked" : "new"));
  const drafts = tab === "review" ? data.estimates.filter((e) => e.status === "draft") : [];
  const pendingMail =
    tab === "review" ? data.estimates.filter((e) => e.email_state === "pending") : [];
  const count = items.length + drafts.length + pendingMail.length;
  return (
    <div className="home-columns">
      <section className="panel desk" id="shop-desk" tabIndex={-1}>
        <div className="section-head">
          <h2>
            <ClipboardList />
            Shop desk
          </h2>
          <div className="desk-tabs" aria-label="Desk list">
            {(["review", "visits"] as const).map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
                {t === "review" ? "To review" : "Visits"}
              </button>
            ))}
          </div>
        </div>
        {items.map((r) => (
          <article className="desk-entry" key={r.id}>
            <span className="icon-box">
              {r.status === "booked" ? (
                <CalendarDays />
              ) : r.channel === "sms" ? (
                <MessageSquare />
              ) : (
                <PhoneIncoming />
              )}
            </span>
            <div>
              <b>
                {r.customer_id ? (
                  <a href={"#customers/" + r.customer_id}>{r.customer_name || r.phone}</a>
                ) : (
                  r.phone || "Unknown caller"
                )}
              </b>
              <small>
                {r.kind === "appointment"
                  ? r.status === "booked"
                    ? "Scheduled visit"
                    : "Appointment request"
                  : r.channel === "sms"
                    ? "Incoming text"
                    : "Incoming call"}{" "}
                · {dateText(r.starts_at || r.created_at, true)}
              </small>
              <p>{r.message}</p>
              <div className="actions wrap">
                <button
                  className="link-btn"
                  onClick={() => edit({ type: "appointment", request: r })}
                >
                  {r.status === "booked" ? "Reschedule" : "Book visit"}
                </button>
                <button
                  className="link-btn"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api("/api/reception/" + r.id, jsonBody("PATCH", { status: "done" }));
                      refresh();
                    })
                  }
                >
                  <Check size={15} />
                  {r.status === "booked" ? "Complete visit" : "Mark reviewed"}
                </button>
              </div>
            </div>
          </article>
        ))}
        {pendingMail.map((e) => (
          <article className="desk-entry" key={e.id}>
            <span className="icon-box">
              <FilePenLine />
            </span>
            <div>
              <b>{e.customer_name || "Approved estimate"}</b>
              <p>Email is waiting to be queued.</p>
              <button
                className="link-btn"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const r = await api<{ queued_email: boolean }>(
                      "/api/estimates/" + e.id + "/deliver",
                      jsonBody("POST", {}),
                    );
                    if (!r.queued_email)
                      throw new Error(
                        "Email queue is unavailable. The approved estimate is saved.",
                      );
                    refresh();
                  })
                }
              >
                Retry email
              </button>
            </div>
          </article>
        ))}
        {drafts.map((e) => (
          <button
            className="desk-entry clickable"
            key={e.id}
            onClick={() => edit({ type: "estimate", estimate: e })}
          >
            <span className="icon-box">
              <FilePenLine />
            </span>
            <span>
              <b>{e.customer_name || "Unassigned estimate"}</b>
              <small>Draft estimate · {money(e.total_cents)}</small>
              <span className="excerpt">{e.summary}</span>
            </span>
          </button>
        ))}
        {count === 0 && (
          <div className="desk-empty">
            <span className="empty-icon">
              {tab === "review" ? <CheckCheck /> : <CalendarCheck />}
            </span>
            <div>
              <h3>{tab === "review" ? "You’re all caught up" : "No visits scheduled"}</h3>
              <p>
                {tab === "review"
                  ? "New messages, call notes and draft estimates appear here."
                  : "Book a visit or confirm a request from the reception desk."}
              </p>
            </div>
          </div>
        )}
        <ErrorLine text={error} />
      </section>
      <section className="panel shortcuts">
        <h2>
          <Zap />
          Quick actions
        </h2>
        {[
          { label: "Write an invoice", Icon: ReceiptText, type: "invoice" },
          { label: "Add a customer", Icon: UserRoundPlus, type: "customer" },
          { label: "Book a visit", Icon: CalendarDays, type: "appointment" },
        ].map(({ label, Icon, type }) => (
          <button key={type} className="shortcut" onClick={() => edit({ type } as Editor)}>
            <Icon size={20} />
            <span>{label}</span>
            <Plus size={15} />
          </button>
        ))}
      </section>
    </div>
  );
}
export default function App() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  if (hash.startsWith("#pay/")) return <PayMeGuest key={hash} token={hash.slice(5)} />;
  return (
    <SessionGate>
      {(email, logout) => <Workspace key={email} email={email} logout={logout} />}
    </SessionGate>
  );
}
function Workspace({ email, logout }: { email: string; logout: () => Promise<void> }) {
  const [{ view, id }, setRoute] = useState(route),
    [data, setData] = useState<Data>(),
    [failed, setFailed] = useState(""),
    [notice, setNotice] = useState(""),
    [editor, setEditor] = useState<Editor>(),
    [version, setVersion] = useState(0);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++revision.current;
    try {
      const [dash, customers, config, est, bills, inv, desk, engine] = await Promise.all([
        api<{ metrics: Metrics }>("/api/dashboard"),
        allCustomers(),
        api<Pick<Data, "settings" | "connections" | "brand_version">>("/api/settings"),
        api<{ estimates: Estimate[] }>("/api/estimates"),
        api<{ billing: Billing[] }>("/api/billing"),
        api<{ invoices: Invoice[] }>("/api/invoices"),
        api<{ reception: Reception[] }>("/api/reception"),
        api<Engine>("/api/checkout"),
      ]);
      if (seq !== revision.current) return;
      setData({
        engine,
        metrics: dash.metrics,
        customers,
        ...config,
        estimates: est.estimates,
        bills: bills.billing,
        invoices: inv.invoices,
        reception: desk.reception,
      });
      setFailed("");
      setVersion((v) => v + 1);
    } catch (e) {
      if (seq === revision.current) {
        setFailed((e as Error).message);
        setData(undefined);
      }
    }
  }, []);
  useEffect(() => {
    void refresh();
    const change = () => {
      setRoute(route());
      setEditor(undefined);
      setNotice("");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => {
      revision.current++;
      window.removeEventListener("hashchange", change);
    };
  }, [refresh]);
  const PageIcon = navigation.find((n) => n.id === view)?.Icon || Settings2;
  const deskReady = Boolean(data);
  useEffect(() => {
    if (deskReady && view === "home" && id === "desk") {
      const el = document.getElementById("shop-desk");
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "start" });
    }
  }, [deskReady, view, id]);
  function saved(s: string) {
    setEditor(undefined);
    setNotice(s);
    void refresh();
  }
  const props = {
    customers: data?.customers || [],
    close: () => {
      setEditor(undefined);
      if (editor?.type === "estimate") void refresh();
    },
    saved,
  };
  const today = new Date().toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  return (
    <>
      <a
        className="skip"
        href="#workspace-main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("workspace-main")?.focus();
        }}
      >
        Skip to workspace
      </a>
      <header className="mast">
        <div className="mast-inner">
          <a href="#home" className="brand" aria-label="Cappy’s Electrical home">
            <Brand version={data?.brand_version || ""} />
          </a>
          <nav aria-label="Workspace">
            {navigation.map(({ id: key, label, Icon }) => (
              <a key={key} href={"#" + key} aria-current={view === key ? "page" : undefined}>
                <Icon size={18} />
                <span>{label}</span>
              </a>
            ))}
          </nav>
          <a
            className="settings-link"
            href="#settings"
            aria-current={view === "settings" ? "page" : undefined}
          >
            <Settings2 size={18} />
            <span>Settings</span>
          </a>
        </div>
      </header>
      <main className="workspace" id="workspace-main" tabIndex={-1}>
        {!(view === "customers" && id) && (
          <div className={"page-head " + (view === "home" ? "" : "interior-head head-" + view)}>
            <div className={view === "home" ? undefined : "instrument-title"}>
              {view !== "home" && (
                <span className="instrument-mark" aria-hidden="true">
                  <PageIcon />
                </span>
              )}
              <div>
                <div className="kicker">{view === "home" ? today : "The Electric Ledger"}</div>
                <h1 className={view === "home" ? "ledger-title" : undefined}>{pages[view]}</h1>
              </div>
            </div>
            <div className="actions wrap">
              {view === "home" && (
                <button
                  className="primary"
                  disabled={!data}
                  onClick={() => setEditor({ type: "estimate" })}
                >
                  <FilePenLine size={19} />
                  New estimate
                </button>
              )}
              {view === "customers" && (
                <>
                  <button
                    className="subtle"
                    disabled={!data}
                    onClick={() => setEditor({ type: "import" })}
                  >
                    <Upload size={17} />
                    Import
                  </button>
                  <button
                    className="primary"
                    disabled={!data}
                    onClick={() => setEditor({ type: "customer" })}
                  >
                    <Plus size={18} />
                    Add customer
                  </button>
                </>
              )}
              {view === "billing" && (
                <>
                  <button
                    className="subtle"
                    disabled={!data}
                    onClick={() => setEditor({ type: "schedule" })}
                  >
                    <RefreshCw size={17} />
                    New recurring bill
                  </button>
                  <button
                    className="subtle"
                    disabled={!data}
                    onClick={() => setEditor({ type: "import" })}
                  >
                    <Upload size={17} />
                    Import
                  </button>
                  <button
                    className="primary"
                    disabled={!data}
                    onClick={() => setEditor({ type: "invoice" })}
                  >
                    <Plus size={18} />
                    New invoice
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {notice && (
          <div className="notice" role="status">
            <CheckCheck size={18} />
            <span>{notice}</span>
            <button className="icon-btn" aria-label="Dismiss notice" onClick={() => setNotice("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {failed && (
          <div className="load-error" role="alert">
            <p>{failed}</p>
            <button className="subtle" onClick={() => void refresh()}>
              <RefreshCw size={15} />
              Retry
            </button>
          </div>
        )}
        {view === "home" && <Instruments metrics={data?.metrics || null} />}
        {!data && !failed && <p role="status">Opening your shop workspace…</p>}

        {data && (
          <>
            {view === "home" && <Desk data={data} edit={setEditor} refresh={refresh} />}
            {view === "customers" &&
              (id ? (
                <CustomerRecord id={id} version={version} edit={setEditor} />
              ) : (
                <Customers
                  customers={data.customers}
                  bills={data.bills}
                  edit={setEditor}
                  select={(key) => {
                    window.location.hash = "customers/" + encodeURIComponent(key);
                  }}
                />
              ))}
            {view === "billing" && (
              <BillingPage
                key={id}
                initialSection={id.split("/")[0] === "recurring" ? "recurring" : "invoices"}
                initialCustomer={id.split("/")[1] || ""}
                bills={data.bills}
                invoices={data.invoices}
                edit={setEditor}
                changed={refresh}
              />
            )}
            {view === "settings" && (
              <>
                <PayMeSettings
                  engine={data.engine}
                  changed={() => saved("Checkout settings saved.")}
                  createSchedule={() => setEditor({ type: "schedule" })}
                />
                <SettingsPage
                  key={version}
                  settings={data.settings}
                  connections={data.connections}
                  onSave={saved}
                />
                <OwnerAccount email={email} logout={logout} />
              </>
            )}
            {view === "assistant" && (
              <Assistant
                customers={data.customers}
                edit={setEditor}
                configured={data.connections.assistant}
                avatar={data.settings.assistant.has_avatar}
              />
            )}
          </>
        )}
        {editor?.type === "customer" && (
          <BusinessCustomerForm {...props} customer={editor.customer} />
        )}
        {editor?.type === "invoice" && data && (
          <ItemInvoiceForm
            engine={data.engine}
            {...props}
            initialAmount={editor.amount}
            customerId={editor.customerId}
          />
        )}
        {editor?.type === "receipt" && data && (
          <Receipt
            logoVersion={data.brand_version}
            engine={data.engine}
            {...props}
            invoice={editor.invoice}
          />
        )}
        {editor?.type === "schedule" && data && (
          <ScheduleForm
            engine={data.engine}
            {...props}
            customerId={editor.customerId}
            bill={editor.bill}
          />
        )}
        {editor?.type === "estimate" && (
          <EstimateForm
            {...props}
            notes={editor.notes}
            customerId={editor.customerId}
            estimate={editor.estimate}
          />
        )}
        {editor?.type === "appointment" && (
          <AppointmentForm {...props} customerId={editor.customerId} request={editor.request} />
        )}
        {editor?.type === "import" && <ImportDialog close={props.close} changed={refresh} />}
      </main>
      <footer className="shop-footer">
        <span>
          <Zap size={13} />
          Cappy’s Electrical
        </span>
        <span>We repair everything</span>
      </footer>
    </>
  );
}
