import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Building2,
  Mail,
  Phone,
  Pencil,
  FileText,
  CalendarPlus,
  BookUser,
  MapPin,
  MessageSquare,
} from "lucide-react";
import type { Billing, Customer, Estimate, Invoice, Reception } from "../../shared/model";
import type { Editor } from "./Forms";
import { api, dateText, ErrorLine, human, money, SearchBox, Status } from "./ui";

type History = {
  customer: Customer;
  reception: Reception[];
  invoices: Invoice[];
  estimates: Estimate[];
  billing: Billing[];
};
type Edit = (v: Editor) => void;
export function Customers({
  customers,
  select,
}: {
  customers: Customer[];
  select: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const found = customers.filter((c) =>
    [c.name, c.email, c.phone, c.address]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} setValue={setSearch} label="Search by name, phone or address" />
        <small>
          {found.length} {found.length === 1 ? "customer" : "customers"}
        </small>
      </div>
      {found.length ? (
        <div className="customer-grid">
          {found.map((c) => (
            <button className="customer-tile" key={c.id} onClick={() => select(c.id)}>
              <span className="tile-head">
                <span className="initials">
                  {c.name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((n) => n[0])
                    .join("")}
                </span>
                <span>
                  <strong>{c.name}</strong>
                  <small>{c.phone || c.email || "View customer record"}</small>
                </span>
              </span>
              {c.address && (
                <span className="tile-address">
                  <MapPin size={16} />
                  {c.address}
                </span>
              )}
              <span className="tile-foot">
                <span>{human(c.billing_status)}</span>
                {c.amount_cents > 0 && <b>{money(c.amount_cents)}</b>}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="blank">
          <BookUser />
          <h2>{search ? "No matching customers" : "Your customer book is ready"}</h2>
          <p>
            {search
              ? "Try another name, address or phone number."
              : "Add the first customer or import a billing export."}
          </p>
        </div>
      )}
    </>
  );
}
export function CustomerRecord({ id, version, edit }: { id: string; version: number; edit: Edit }) {
  const [data, set] = useState<History>(),
    [failure, setFailure] = useState("");
  useEffect(() => {
    let current = true;
    set(undefined);
    setFailure("");
    api<History>("/api/customers/" + encodeURIComponent(id))
      .then((v) => {
        if (current) set(v);
      })
      .catch((e) => {
        if (current) setFailure(e.message);
      });
    return () => {
      current = false;
    };
  }, [id, version]);
  if (!data)
    return (
      <>
        <ErrorLine text={failure} />
        {!failure && <p role="status">Opening customer record…</p>}
      </>
    );
  const { customer: c } = data;
  return (
    <>
      <a className="back" href="#customers">
        <ArrowLeft size={16} />
        Customer book
      </a>
      <div className="record-heading">
        <span className="initials large">
          <Building2 />
        </span>
        <h1>{c.name}</h1>
        <button className="subtle" onClick={() => edit({ type: "customer", customer: c })}>
          <Pencil size={16} />
          Edit customer
        </button>
      </div>
      <div className="detail-grid">
        <div className="stack">
          <section className="panel">
            <h2>Contact details</h2>
            <dl>
              {[
                [<Phone />, c.phone],
                [<Mail />, c.email],
                [<MapPin />, c.address],
              ].map(([icon, value], i) => (
                <div key={i} className="contact-line">
                  {icon}
                  <span>
                    {value || ["No phone on file", "No email on file", "No service address"][i]}
                  </span>
                </div>
              ))}
            </dl>
            <div className="actions wrap">
              {c.phone && (
                <>
                  <a className="subtle button" href={"tel:" + c.phone}>
                    Call
                  </a>
                  <a className="subtle button" href={"sms:" + c.phone}>
                    Text
                  </a>
                </>
              )}
              {c.email && (
                <a className="subtle button" href={"mailto:" + c.email}>
                  Email
                </a>
              )}
            </div>
            <h3>Shop notes</h3>
            <p className="preserve">{c.notes || "No notes yet."}</p>
          </section>
          <button className="action-row" onClick={() => edit({ type: "estimate", customerId: id })}>
            <FileText />
            New estimate
          </button>
          <button className="action-row" onClick={() => edit({ type: "invoice", customerId: id })}>
            <FileText />
            New invoice
          </button>
          <button
            className="action-row"
            onClick={() => edit({ type: "appointment", customerId: id })}
          >
            <CalendarPlus />
            Book a visit
          </button>
        </div>
        <div className="stack">
          <section className="panel">
            <h2>
              <MessageSquare />
              Reception and visits
            </h2>
            {data.reception.length ? (
              data.reception.map((r) => (
                <div className="line-item" key={r.id}>
                  <b>
                    {r.channel === "sms"
                      ? "Incoming text"
                      : r.channel === "call"
                        ? "Incoming call"
                        : "Shop appointment"}{" "}
                    · {human(r.status)}
                  </b>
                  <span>{r.message}</span>
                  <small>{dateText(r.starts_at || r.created_at, true)}</small>
                </div>
              ))
            ) : (
              <p>Calls, texts and visits for this customer will appear here.</p>
            )}
          </section>
          <section className="panel">
            <h2>Billing and estimates</h2>
            {data.invoices.map((i) => (
              <button
                className="line-item clickable"
                key={i.id}
                onClick={() => edit({ type: "receipt", invoice: { ...i, customer_name: c.name } })}
              >
                <b>
                  {i.reference} · {money(i.amount_cents)}
                </b>
                <span>{i.description}</span>
                <Status value={i.status} />
              </button>
            ))}
            {data.billing.map((b) => (
              <div className="line-item" key={b.id}>
                <b>
                  {money(b.amount_cents)} · {human(b.interval)}
                </b>
                <span>Recurring bill · {human(b.status)}</span>
              </div>
            ))}
            {data.estimates.map((e) => (
              <div className="line-item" key={e.id}>
                <b>Estimate · {money(e.total_cents)}</b>
                <span>{e.summary}</span>
                {e.status === "draft" ? (
                  <button
                    className="link-btn"
                    onClick={() => edit({ type: "estimate", estimate: e })}
                  >
                    Review draft
                  </button>
                ) : (
                  <Status value={e.status} />
                )}
              </div>
            ))}
            {!data.invoices.length && !data.billing.length && !data.estimates.length && (
              <p>No bills or estimates on file yet.</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
