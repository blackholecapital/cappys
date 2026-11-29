import { cadence } from "../../shared/business";
import { useState } from "react";
import { CreditCard, ReceiptText, Repeat2 } from "lucide-react";
import type { Billing, Invoice } from "../../shared/model";
import type { Editor } from "./Forms";
import {
  api,
  dateText,
  ErrorLine,
  human,
  jsonBody,
  money,
  SearchBox,
  Status,
  useAction,
} from "./ui";
export default function BillingPage({
  initialSection,
  initialCustomer,
  bills,
  invoices,
  edit,
  changed,
}: {
  initialSection: "invoices" | "recurring";
  initialCustomer: string;
  bills: Billing[];
  invoices: Invoice[];
  edit: (v: Editor) => void;
  changed: () => void;
}) {
  const [section, setSection] = useState<"invoices" | "recurring">(initialSection),
    [search, setSearch] = useState(
      bills.find((b) => b.customer_id === initialCustomer)?.customer_name || "",
    ),
    [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const { busy, error, run } = useAction(),
    term = search.trim().toLowerCase();
  const matches = invoices.filter((i) =>
    (i.customer_name + " " + i.reference + " " + i.description).toLowerCase().includes(term),
  );
  const schedules = bills.filter((b) => b.customer_name.toLowerCase().includes(term));
  const activate = (b: Billing) =>
    run(async () => {
      const v = await api<{ url: string }>(
        "/api/checkout/links",
        jsonBody("POST", { id: b.id, kind: "recurring" }),
      );
      setLink({ id: b.id, url: v.url });
      changed();
    });
  return (
    <>
      <div className="toolbar">
        <div className="segmented">
          {(["invoices", "recurring"] as const).map((v) => (
            <button
              aria-pressed={section === v}
              key={v}
              onClick={() => {
                setSection(v);
                setSearch("");
              }}
            >
              {v === "invoices" ? <ReceiptText size={16} /> : <Repeat2 size={16} />}{" "}
              {v === "invoices" ? "Invoices" : "Recurring"}
            </button>
          ))}
        </div>
        <SearchBox value={search} setValue={setSearch} label="Search billing" />
      </div>
      <ErrorLine text={error} />
      {section === "invoices" ? (
        <section className="panel">
          <div className="section-head">
            <h2>One-time invoices</h2>
            <span>{matches.length}</span>
          </div>
          {matches.map((i) => (
            <button
              className="billing-row"
              key={i.id}
              onClick={() => edit({ type: "receipt", invoice: i })}
            >
              <span>
                <b>{i.customer_name}</b>
                <small>
                  {i.reference} · {i.description}
                </small>
              </span>
              <span>{i.due_date ? dateText(i.due_date) : "No due date"}</span>
              <b>
                {money(
                  i.status === "open" ? i.amount_cents - i.opening_credit_cents : i.amount_cents,
                )}
              </b>
              <Status value={i.status} />
            </button>
          ))}
          {!matches.length && (
            <div className="empty">
              <ReceiptText />
              <p>
                {search
                  ? "No invoices match your search."
                  : "Your one-time invoices will appear here."}
              </p>
            </div>
          )}
        </section>
      ) : (
        <section className="panel">
          <div className="section-head">
            <h2>Recurring schedules</h2>
            <button className="subtle" onClick={() => edit({ type: "schedule" })}>
              Add schedule
            </button>
          </div>
          {schedules.map((b) => (
            <article className="schedule" key={b.id}>
              <div className="billing-row">
                <span>
                  <b>{b.customer_name}</b>
                  <small>
                    {b.plan_name ? b.plan_name + " · " : ""}
                    {cadence(b.interval)} ·{" "}
                    {b.next_bill_at ? dateText(b.next_bill_at) : "No first date set"}
                  </small>
                </span>
                <b>{money(b.amount_cents)}</b>
                <Status value={b.status} />
              </div>
              <div className="actions wrap">
                {b.status === "pending" && (
                  <button className="subtle" onClick={() => edit({ type: "schedule", bill: b })}>
                    Edit schedule
                  </button>
                )}
                {["pending", "setup_pending"].includes(b.status) && (
                  <button className="subtle" disabled={busy} onClick={() => void activate(b)}>
                    <CreditCard size={16} />
                    {b.status === "pending" ? "Start autopay" : "View authorization link"}
                  </button>
                )}
                {(b.status === "setup_pending" || link?.id === b.id) && (
                  <button
                    className="link-btn"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api(
                          "/api/checkout/links/revoke",
                          jsonBody("POST", { id: b.id, kind: "recurring" }),
                        );
                        setLink(null);
                        changed();
                      })
                    }
                  >
                    Close link
                  </button>
                )}
                {["active", "paused"].includes(b.status) && (
                  <button
                    disabled={busy}
                    className="subtle"
                    onClick={() =>
                      void run(async () => {
                        await api(
                          "/api/billing/" + b.id,
                          jsonBody("PATCH", {
                            status: b.status === "active" ? "paused" : "active",
                          }),
                        );
                        changed();
                      })
                    }
                  >
                    {b.status === "active" ? "Pause collection" : "Resume collection"}
                  </button>
                )}
              </div>
              {link?.id === b.id && (
                <label>
                  Share this authorization link with the customer
                  <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
                </label>
              )}
            </article>
          ))}
          {!schedules.length && (
            <div className="empty">
              <Repeat2 />
              <p>
                {search
                  ? "No schedules match your search."
                  : "Recurring schedules start here. Each customer authorizes their own autopay."}
              </p>
            </div>
          )}
        </section>
      )}
    </>
  );
}
