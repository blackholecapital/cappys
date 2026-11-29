import { useState } from "react";
import { Building2, UserRound, Plus, Trash2, ReceiptText } from "lucide-react";
import type { Customer } from "../../shared/model";
import {
  blankProfile,
  contactName,
  fromDecimal,
  lineTotal,
  shopDay,
  totals,
  couponAmount,
  type Engine,
  type Profile,
  type Line,
} from "../../shared/business";
import { api, CustomerSelect, jsonBody, money, type Saved } from "./ui";
import { Form } from "./Forms";
type Common = { customers: Customer[]; close: () => void; saved: Saved };

export function BusinessCustomerForm({ customer, close, saved }: { customer?: Customer } & Common) {
  const [p, setP] = useState({ ...blankProfile, ...customer?.profile });
  const [company, setCompany] = useState(Boolean(p.company));
  const originalDisplayName =
    customer?.name &&
    ![customer.profile?.company, contactName(customer.profile)].includes(customer.name)
      ? customer.name
      : "";
  const [form, setForm] = useState({
    name: originalDisplayName,
    phone: customer?.phone || "",
    email: customer?.email || "",
    address: customer?.address || "",
    notes: customer?.notes || "",
  });
  const [separate, setSeparate] = useState(Boolean(p.billing_street));
  const change = (k: keyof Profile, v: string) => setP({ ...p, [k]: v });
  const pf = (k: keyof Profile, label: string, auto = "off", type = "text", wide = false) => (
    <label className={wide ? "wide" : undefined}>
      {label}
      <input
        type={type}
        autoComplete={auto}
        maxLength={320}
        value={p[k]}
        onChange={(e) => change(k, e.target.value)}
      />
    </label>
  );
  const base = (k: keyof typeof form, label: string, auto: string, type = "text", wide = false) => (
    <label className={wide ? "wide" : undefined}>
      {label}
      <input
        type={type}
        autoComplete={auto}
        maxLength={k === "name" ? 200 : 320}
        value={form[k]}
        onChange={(e) => setForm({ ...form, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <Form
      title={customer ? "Edit customer" : "Add customer"}
      label="Save customer"
      close={close}
      submit={async () => {
        const data = { ...p };
        if (!company) data.company = "";
        if (!separate)
          for (const k of [
            "billing_street",
            "billing_address2",
            "billing_city",
            "billing_region",
            "billing_postal",
            "billing_country",
          ] as const)
            data[k] = "";
        const name = form.name.trim() || data.company.trim() || contactName(data);
        if (!name) throw Error("Enter a contact name or company name.");
        await api(
          customer ? "/api/customers/" + customer.id : "/api/customers",
          jsonBody(customer ? "PATCH" : "POST", { ...form, name, profile: data }),
        );
        saved("Customer saved.");
      }}
    >
      <div className="segmented contact-type" aria-label="Customer type">
        {[
          { v: false, label: "Person", Icon: UserRound },
          { v: true, label: "Company", Icon: Building2 },
        ].map(({ v, label, Icon }) => (
          <button
            type="button"
            aria-pressed={company === v}
            key={label}
            onClick={() => setCompany(v)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>
      {originalDisplayName && (
        <label>
          Account display name
          <input
            value={form.name}
            maxLength={200}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
      )}
      <div className="fields">
        {company && (
          <label className="wide">
            Company name
            <input
              autoComplete="organization"
              required
              maxLength={200}
              value={p.company}
              onChange={(e) => change("company", e.target.value)}
            />
          </label>
        )}
        {pf("first_name", company ? "Contact first name" : "First name", "given-name")}
        {pf("last_name", company ? "Contact last name" : "Last name", "family-name")}
        {company && pf("title", "Role / department", "organization-title")}
        {base("phone", "Phone", "tel", "tel")}
        {base("email", "Contact email", "email", "email")}
        {pf("alternate_phone", "Alternate phone", "section-alt tel", "tel")}
      </div>
      <details className="form-section" open={undefined}>
        <summary>Account and billing contact</summary>
        <div className="fields">
          {!originalDisplayName && base("name", "Account display name", "off")}
          {pf("billing_email", "Billing email", "section-billing email", "email")}
        </div>
      </details>
      <h3 className="field-heading">Service address</h3>
      <div className="fields">
        {base("address", "Street address", "section-service address-line1", "text", true)}
        {pf("address2", "Unit / suite", "section-service address-line2")}
        {pf("city", "City", "section-service address-level2")}
        {pf("region", "State / province", "section-service address-level1")}
        {pf("postal", "ZIP / postal code", "section-service postal-code")}
        {pf("country", "Country", "section-service country-name")}
      </div>
      <label className="tick-label">
        <input type="checkbox" checked={separate} onChange={(e) => setSeparate(e.target.checked)} />
        Use a separate billing address
      </label>
      {separate && (
        <div className="fields">
          <label className="wide">
            Billing street address
            <input
              required
              autoComplete="billing address-line1"
              value={p.billing_street}
              maxLength={320}
              onChange={(e) => change("billing_street", e.target.value)}
            />
          </label>
          {pf("billing_address2", "Billing unit / suite", "billing address-line2")}
          {pf("billing_city", "Billing city", "billing address-level2")}
          {pf("billing_region", "Billing state / province", "billing address-level1")}
          {pf("billing_postal", "Billing ZIP / postal code", "billing postal-code")}
          {pf("billing_country", "Billing country", "billing country-name")}
        </div>
      )}
      <label>
        Shop notes
        <textarea
          rows={2}
          maxLength={2400}
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
      </label>
    </Form>
  );
}
type Row = { id: string; description: string; quantity: string; unit: string };
const row = (amount = ""): Row => ({
  id: crypto.randomUUID(),
  description: "",
  quantity: "1",
  unit: amount,
});
const dueAfter = (days: number) => {
  const day = new Date(shopDay() + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};
export function ItemInvoiceForm({
  customerId,
  initialAmount,
  customers,
  engine,
  close,
  saved,
}: { customerId?: string; initialAmount?: string; engine: Engine } & Common) {
  const [customer, setCustomer] = useState(customerId || ""),
    [rows, setRows] = useState([row(initialAmount)]),
    [due, setDue] = useState(dueAfter(engine.config.due_days)),
    [tax, setTax] = useState(""),
    [coupon, setCoupon] = useState(""),
    [po, setPO] = useState(""),
    [notes, setNotes] = useState(engine.config.terms),
    [id] = useState(() => crypto.randomUUID());
  const lines: Line[] = rows.map((r) => ({
    description: r.description.trim(),
    qty: Number(r.quantity),
    unit_cents: fromDecimal(r.unit || "0"),
  }));
  const subtotal = totals(lines).subtotal,
    taxCents = fromDecimal(tax || "0"),
    choices = engine.coupons.filter(
      (c) =>
        c.active && (!c.expiry || c.expiry >= shopDay()) && (!c.max_uses || c.uses < c.max_uses),
    ),
    c = choices.find((x) => x.code === coupon);
  const discount = c ? couponAmount(c, subtotal) : 0;
  const change = (id: string, key: keyof Row, value: string) =>
    setRows(rows.map((r) => (r.id === id ? { ...r, [key]: value } : r)));
  return (
    <Form
      title="New invoice"
      label="Create invoice"
      close={close}
      submit={async () => {
        await api(
          "/api/invoices",
          jsonBody("POST", {
            id,
            customer_id: customer,
            lines,
            tax_cents: taxCents,
            coupon_code: coupon,
            po,
            notes,
            due_date: due,
          }),
        );
        saved("Invoice created.");
      }}
    >
      <CustomerSelect customers={customers} id={customer} setId={setCustomer} />
      <div className="fields">
        <label>
          Due date
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label>
          PO / job reference
          <input value={po} onChange={(e) => setPO(e.target.value)} maxLength={120} />
        </label>
      </div>
      <h3 className="field-heading">
        <ReceiptText size={17} />
        Invoice lines
      </h3>
      {rows.map((r, i) => (
        <div className="invoice-entry" key={r.id}>
          <label className="work-line">
            Item or work performed
            <input
              aria-label={"Description for line " + (i + 1)}
              required
              maxLength={1200}
              value={r.description}
              onChange={(e) => change(r.id, "description", e.target.value)}
            />
          </label>
          <label>
            Quantity
            <input
              aria-label={"Quantity for line " + (i + 1)}
              type="number"
              inputMode="decimal"
              required
              min=".01"
              max="99999"
              step=".01"
              value={r.quantity}
              onChange={(e) => change(r.id, "quantity", e.target.value)}
            />
          </label>
          <label>
            Unit price ($)
            <input
              aria-label={"Unit price for line " + (i + 1)}
              type="number"
              inputMode="decimal"
              required
              min="0"
              max="999999.99"
              step=".01"
              value={r.unit}
              onChange={(e) => change(r.id, "unit", e.target.value)}
            />
          </label>
          <span className="extended">{money(lineTotal(lines[i]) || 0)}</span>
          <button
            className="icon-btn"
            type="button"
            disabled={rows.length === 1}
            aria-label={"Remove line " + (i + 1)}
            onClick={() => setRows(rows.filter((x) => x.id !== r.id))}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="subtle"
        disabled={rows.length >= 60}
        onClick={() => setRows([...rows, row()])}
      >
        <Plus size={16} />
        Add line
      </button>
      <div className="fields">
        <label>
          Tax amount ($)
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step=".01"
            value={tax}
            onChange={(e) => setTax(e.target.value)}
            placeholder="0.00"
          />
        </label>
        {engine.config.coupons && (
          <label>
            Coupon
            <select aria-label="Coupon" value={coupon} onChange={(e) => setCoupon(e.target.value)}>
              <option value="">None</option>
              {choices.map((c) => (
                <option key={c.id} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label>
        Invoice notes / terms
        <textarea
          rows={2}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <div className="ledger-totals">
        <span>
          Subtotal <b>{money(subtotal || 0)}</b>
        </span>
        {discount > 0 && (
          <span>
            Coupon <b>−{money(discount)}</b>
          </span>
        )}
        {taxCents > 0 && (
          <span>
            Tax <b>{money(taxCents)}</b>
          </span>
        )}
        <strong>
          Total <b>{money((subtotal || 0) + (taxCents || 0) - discount)}</b>
        </strong>
      </div>
    </Form>
  );
}
