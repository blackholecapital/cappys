import { billingAddress, serviceAddress, contactName, cadence } from "../../shared/business";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Repeat2,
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
  bills,
  edit,
  select,
}: {
  customers: Customer[];
  bills: Billing[];
  edit: Edit;
  select: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const schedules = new Map(
    bills.filter((b) => b.status !== "canceled").map((b) => [b.customer_id, b]),
  );
  const [filter, setFilter] = useState("all");
  const found = customers
    .filter((c) => filter === "all" || schedules.has(c.id))
    .filter((c) =>
      [
        c.name,
        c.profile?.company,
        contactName(c.profile),
        c.email,
        c.profile?.billing_email,
        c.phone,
        c.profile?.alternate_phone,
        serviceAddress(c),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    );
  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} setValue={setSearch} label="Search by name, phone or address" />
        <label className="customer-filter">
          <span className="sr-only">Customer filter</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All customers</option>
            <option value="recurring">Recurring billing</option>
          </select>
        </label>
        <small>
          {found.length} {found.length === 1 ? "customer" : "customers"}
        </small>
      </div>
      {found.length ? (
        <div className="customer-grid">
          {found.map((c) => {
            const bill = schedules.get(c.id),
              name = c.profile?.company || c.name;
            return (
              <article className="customer-tile" key={c.id}>
                <button
                  className="tile-record"
                  onClick={() => select(c.id)}
                  aria-label={"Open " + name}
                >
                  <span className="initials">
                    {name
                      .trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((n) => n[0])
                      .join("")
                      .toUpperCase()}
                  </span>
                  <span>
                    <strong>{name}</strong>
                    <small>
                      {contactName(c.profile) || c.email || c.phone || "Customer record"}
                    </small>
                  </span>
                  <ArrowUpRight size={16} />
                </button>
                {serviceAddress(c) && (
                  <p className="tile-address">
                    <MapPin size={15} />
                    {serviceAddress(c)}
                  </p>
                )}
                <div className="tile-actions">
                  <ContactActions c={c} />
                </div>
                <button className="tile-plan" onClick={() => openPlan(bill, c, edit)}>
                  <Repeat2 size={16} />
                  <span>
                    {bill
                      ? (bill.plan_name || "Recurring billing") + " · " + human(bill.status)
                      : "Set up recurring billing"}
                  </span>
                  {bill && (
                    <b>
                      {money(bill.amount_cents)} <small>{cadence(bill.interval)}</small>
                    </b>
                  )}
                </button>
              </article>
            );
          })}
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
function ContactActions({ c }: { c: Customer }) {
  const phone = c.phone || c.profile?.alternate_phone;
  const channels = [
    { label: "Call", Icon: Phone, value: phone, scheme: "tel:" },
    { label: "Text", Icon: MessageSquare, value: phone, scheme: "sms:" },
    { label: "Email", Icon: Mail, value: c.email || c.profile?.billing_email, scheme: "mailto:" },
  ];
  return (
    <>
      {channels.map(({ label, Icon, value, scheme }) =>
        value ? (
          <a
            key={label}
            className="contact-action"
            href={scheme + value}
            aria-label={label + " " + c.name}
          >
            <Icon size={16} />
            {label}
          </a>
        ) : (
          <span
            key={label}
            className="contact-action missing"
            title={"No " + (label === "Email" ? "email" : "phone") + " on file"}
          >
            <Icon size={16} />
            {label}
          </span>
        ),
      )}
    </>
  );
}
function openPlan(b: Billing | undefined, c: Customer, edit: Edit) {
  if (!b) edit({ type: "schedule", customerId: c.id });
  else if (b.status === "pending")
    edit({ type: "schedule", customerId: c.id, bill: { ...b, customer_name: c.name } });
  else window.location.hash = "billing/recurring/" + encodeURIComponent(c.id);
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
      <div className="record-heading interior-head head-customers">
        <span className="instrument-mark" aria-hidden="true">
          <Building2 />
        </span>
        <div>
          <div className="kicker">Customer account</div>
          <h1>{c.profile?.company || c.name}</h1>
        </div>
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
                [<Building2 />, c.profile?.company],
                [
                  <BookUser />,
                  [contactName(c.profile), c.profile?.title].filter(Boolean).join(" · "),
                ],
                [<Phone />, c.phone],
                [<Mail />, c.email],
                [<MapPin />, serviceAddress(c)],
                [
                  <Phone />,
                  c.profile?.alternate_phone ? "Alternate · " + c.profile.alternate_phone : "",
                ],
                [<Mail />, c.profile?.billing_email ? "Billing · " + c.profile.billing_email : ""],
                [<MapPin />, c.profile?.billing_street ? "Bill to · " + billingAddress(c) : ""],
              ]
                .filter(([, value]) => Boolean(value))
                .map(([icon, value], i) => (
                  <div key={i} className="contact-line">
                    {icon}
                    <span>{value}</span>
                  </div>
                ))}
            </dl>
            <div className="tile-actions">
              <ContactActions c={c} />
            </div>
            <h3>Shop notes</h3>
            <p className="preserve">{c.notes || "No notes yet."}</p>
          </section>
          <button className="action-row" onClick={() => edit({ type: "estimate", customerId: id })}>
            <FileText />
            New estimate
          </button>
          <button
            className="action-row"
            onClick={() =>
              openPlan(
                data.billing.find((b) => b.status !== "canceled"),
                c,
                edit,
              )
            }
          >
            <Repeat2 />
            {data.billing.some((b) => b.status !== "canceled")
              ? "Manage recurring billing"
              : "Set up recurring billing"}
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
                  {money(b.amount_cents)} · {cadence(b.interval)}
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
