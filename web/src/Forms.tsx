import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mic, Square, FileCheck2 } from "lucide-react";
import type { Customer, Billing, Estimate, Invoice, Reception } from "../../shared/model";
import {
  api,
  CustomerSelect,
  dateText,
  ErrorLine,
  human,
  jsonBody,
  Modal,
  money,
  Status,
  useAction,
  type Saved,
} from "./ui";

export type Editor =
  | { type: "customer"; customer?: Customer }
  | { type: "estimate"; customerId?: string; estimate?: Estimate; notes?: string }
  | { type: "schedule"; customerId?: string; bill?: Billing }
  | { type: "invoice"; customerId?: string; amount?: string }
  | { type: "receipt"; invoice: Invoice }
  | { type: "appointment"; customerId?: string; request?: Reception }
  | { type: "import" };
type Props = { customers: Customer[]; close: () => void; saved: Saved };
function Form({
  title,
  submit,
  close,
  children,
  label,
}: {
  title: string;
  submit: () => Promise<void>;
  close: () => void;
  children: ReactNode;
  label: string;
}) {
  const { busy, error, run } = useAction();
  return (
    <Modal title={title} close={close} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(submit);
        }}
      >
        <fieldset disabled={busy}>{children}</fieldset>
        <ErrorLine text={error} />
        <div className="form-actions">
          <button type="button" className="subtle" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : label}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function CustomerForm({ customer, close, saved }: { customer?: Customer } & Props) {
  const [form, set] = useState({
    name: customer?.name || "",
    email: customer?.email || "",
    phone: customer?.phone || "",
    address: customer?.address || "",
    notes: customer?.notes || "",
    monthly: "",
  });
  function field(key: keyof typeof form, value: string) {
    set({ ...form, [key]: value });
  }
  return (
    <Form
      title={customer ? "Edit customer" : "Add customer"}
      close={close}
      label="Save customer"
      submit={async () => {
        await api(
          customer ? "/api/customers/" + customer.id : "/api/customers",
          jsonBody(customer ? "PATCH" : "POST", {
            ...form,
            amount_cents: Math.round(Number(form.monthly || 0) * 100),
          }),
        );
        saved("Customer saved.");
      }}
    >
      <div className="fields">
        <label className="wide">
          Customer or business name
          <input
            autoFocus
            autoComplete="name"
            maxLength={200}
            required
            value={form.name}
            onChange={(e) => field("name", e.target.value)}
          />
        </label>
        <label>
          Phone
          <input
            type="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(e) => field("phone", e.target.value)}
          />
        </label>
        <label>
          Email
          <input
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={(e) => field("email", e.target.value)}
          />
        </label>
        <label className="wide">
          Service address
          <input
            autoComplete="street-address"
            value={form.address}
            onChange={(e) => field("address", e.target.value)}
          />
        </label>
        <label className="wide">
          Shop notes
          <textarea
            maxLength={2400}
            rows={3}
            value={form.notes}
            placeholder="Service access, site contact, or job notes"
            onChange={(e) => field("notes", e.target.value)}
          />
        </label>
        {!customer && (
          <label>
            Monthly bill (optional)
            <input
              type="number"
              inputMode="decimal"
              min="0"
              max="999999.99"
              step=".01"
              value={form.monthly}
              onChange={(e) => field("monthly", e.target.value)}
            />
          </label>
        )}
      </div>
    </Form>
  );
}
export function InvoiceForm({
  customerId,
  initialAmount,
  customers,
  close,
  saved,
}: { customerId?: string; initialAmount?: string } & Props) {
  const [customer, setCustomer] = useState(customerId || ""),
    [summary, setSummary] = useState(""),
    [amount, setAmount] = useState(initialAmount || ""),
    [due, setDue] = useState(""),
    [id] = useState(() => crypto.randomUUID());
  return (
    <Form
      title="New invoice"
      close={close}
      label="Create invoice"
      submit={async () => {
        await api(
          "/api/invoices",
          jsonBody("POST", {
            id,
            customer_id: customer,
            description: summary,
            amount_cents: Math.round(Number(amount) * 100),
            due_date: due,
          }),
        );
        saved("Invoice created.");
      }}
    >
      <CustomerSelect customers={customers} id={customer} setId={setCustomer} />
      <label>
        Work performed
        <textarea
          required
          rows={3}
          maxLength={1200}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="What was the customer billed for?"
        />
      </label>
      <div className="fields">
        <label>
          Amount ($)
          <input
            required
            type="number"
            inputMode="decimal"
            min=".01"
            max="999999.99"
            step=".01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          Due date
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
    </Form>
  );
}
export function ScheduleForm({
  customerId,
  bill,
  customers,
  close,
  saved,
}: { customerId?: string; bill?: Billing } & Props) {
  const [customer, setCustomer] = useState(bill?.customer_id || customerId || ""),
    [amount, setAmount] = useState(bill ? (bill.amount_cents / 100).toFixed(2) : ""),
    [interval, setInterval] = useState(bill?.interval || "monthly"),
    [date, setDate] = useState(bill?.next_bill_at?.slice(0, 10) || "");
  return (
    <Form
      title={bill ? "Edit recurring bill" : "New recurring bill"}
      close={close}
      label="Save schedule"
      submit={async () => {
        await api(
          bill ? "/api/billing/" + bill.id : "/api/billing",
          jsonBody(bill ? "PATCH" : "POST", {
            customer_id: customer,
            amount_cents: Math.round(Number(amount) * 100),
            interval,
            next_bill_at: date || null,
          }),
        );
        saved("Recurring schedule saved.");
      }}
    >
      <p className="hint">Autopay starts after the customer authorizes checkout.</p>
      {bill ? (
        <p>
          <b>{bill.customer_name}</b>
        </p>
      ) : (
        <CustomerSelect customers={customers} id={customer} setId={setCustomer} />
      )}
      <div className="fields">
        <label>
          Amount ($)
          <input
            required
            type="number"
            inputMode="decimal"
            min=".01"
            step=".01"
            max="999999.99"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          Frequency
          <select value={interval} onChange={(e) => setInterval(e.target.value)}>
            {["weekly", "monthly", "quarterly", "yearly"].map((v) => (
              <option key={v} value={v}>
                {human(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          First bill date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
    </Form>
  );
}
export function Receipt({ invoice, close, saved }: { invoice: Invoice } & Props) {
  const [method, setMethod] = useState("cash"),
    [showPay, setShowPay] = useState(false),
    [url, setUrl] = useState(""),
    [info, setInfo] = useState("");
  const { busy, error, run } = useAction();
  const post = <T,>(suffix: string, body: unknown = {}) =>
    api<T>("/api/invoices/" + invoice.id + "/" + suffix, jsonBody("POST", body));
  return (
    <Modal title="Invoice" close={close} busy={busy}>
      <article className="invoice-paper">
        <small>CAPPY’S ELECTRICAL</small>
        <h3>{invoice.reference}</h3>
        <Status value={invoice.status} />
        <dl>
          <dt>Bill to</dt>
          <dd>{invoice.customer_name}</dd>
          <dt>Work performed</dt>
          <dd>{invoice.description}</dd>
          <dt>Due date</dt>
          <dd>{dateText(invoice.due_date)}</dd>
          <dt>Invoice total</dt>
          <dd className="price">{money(invoice.amount_cents)}</dd>
          {invoice.opening_credit_cents > 0 && (
            <>
              <dt>Prior payments</dt>
              <dd>{money(invoice.opening_credit_cents)}</dd>
            </>
          )}
          <dt>Balance due</dt>
          <dd>
            {money(
              invoice.status === "paid" ? 0 : invoice.amount_cents - invoice.opening_credit_cents,
            )}
          </dd>
        </dl>
      </article>
      <ErrorLine text={error} />
      {info && <p role="status">{info}</p>}
      {url && (
        <label>
          Customer checkout link
          <input readOnly value={url} onFocus={(e) => e.target.select()} />
          <button
            className="subtle"
            onClick={() =>
              void run(async () => {
                await navigator.clipboard.writeText(url);
                setInfo("Link copied.");
              })
            }
          >
            Copy link
          </button>
        </label>
      )}
      <div className="form-actions wrap">
        <button className="subtle" onClick={() => window.print()}>
          Print / save PDF
        </button>
        {invoice.status === "open" && (
          <>
            <button
              className="subtle"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setUrl((await post<{ url: string }>("checkout")).url);
                })
              }
            >
              Create payment link
            </button>
            <button className="primary" onClick={() => setShowPay(!showPay)}>
              Record payment
            </button>
          </>
        )}
      </div>
      {showPay && (
        <div className="inset">
          <label>
            Payment received by
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {["cash", "check", "bank transfer"].map((v) => (
                <option key={v} value={v}>
                  {human(v)}
                </option>
              ))}
            </select>
          </label>
          <p>
            Record {money(invoice.amount_cents - invoice.opening_credit_cents)} received from{" "}
            {invoice.customer_name}.
          </p>
          <div className="form-actions wrap">
            <button
              className="subtle"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await post("close-checkout");
                  setUrl("");
                  setInfo("Any open checkout link is closed.");
                })
              }
            >
              Close checkout link
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await post("payment", { method });
                  saved("Payment recorded.");
                })
              }
            >
              Confirm payment received
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
export function AppointmentForm({
  customerId,
  request,
  customers,
  close,
  saved,
}: { customerId?: string; request?: Reception } & Props) {
  const [customer, setCustomer] = useState(customerId || ""),
    [summary, setSummary] = useState(request?.message || ""),
    [start, setStart] = useState(() => {
      if (!request?.starts_at) return "";
      const d = new Date(request.starts_at);
      return new Date(d.valueOf() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    });
  return (
    <Form
      title={request?.status === "booked" ? "Reschedule visit" : "Book a visit"}
      close={close}
      label="Save appointment"
      submit={async () => {
        await api(
          "/api/reception" + (request ? "/" + request.id : ""),
          jsonBody(request ? "PATCH" : "POST", {
            customer_id: customer,
            starts_at: new Date(start).toISOString(),
            status: "booked",
            message: summary,
          }),
        );
        saved("Visit saved on the shop schedule. Contact the customer to confirm.");
      }}
    >
      {request ? (
        <p>
          <b>{request.customer_name || request.phone || "Caller"}</b>
          <br />
          {request.message}
        </p>
      ) : (
        <>
          <CustomerSelect customers={customers} id={customer} setId={setCustomer} />
          <label>
            Job details
            <textarea
              rows={3}
              maxLength={2000}
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
        </>
      )}
      <label>
        Visit date and time
        <input
          type="datetime-local"
          required
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </label>
      <p className="hint">Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
    </Form>
  );
}
export function EstimateForm({
  estimate,
  customerId,
  notes,
  customers,
  close,
  saved,
}: { estimate?: Estimate; customerId?: string; notes?: string } & Props) {
  const [customer, setCustomer] = useState(estimate?.customer_id || customerId || ""),
    [id, setId] = useState(estimate?.id || ""),
    [draft, setDraft] = useState(estimate?.summary || notes || ""),
    [total, setTotal] = useState(estimate ? (estimate.total_cents / 100).toFixed(2) : "");
  const [recording, setRecording] = useState(false),
    rec = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null),
    open = useRef(true);
  const { busy, error, run } = useAction();
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      if (rec.current?.state === "recording") rec.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  function adopt(r: { id: string; summary: string; total_cents: number }) {
    setDraft(r.summary);
    setId(r.id);
    setTotal((r.total_cents / 100).toFixed(2));
  }
  async function toggle() {
    if (rec.current?.state === "recording") {
      rec.current.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      throw new Error("Voice capture is unavailable here. Type the job details below.");
    const media = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!open.current) {
      media.getTracks().forEach((t) => t.stop());
      return;
    }
    stream.current = media;
    const recorder = new MediaRecorder(media),
      chunks: Blob[] = [];
    rec.current = recorder;
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onstop = () => {
      media.getTracks().forEach((t) => t.stop());
      if (!open.current) return;
      setRecording(false);
      void run(async () => {
        const form = new FormData();
        form.append(
          "audio",
          new Blob(chunks, { type: recorder.mimeType || "audio/webm" }),
          "estimate.webm",
        );
        form.append("customer_id", customer);
        const result = await api<{ estimate: Estimate }>("/api/estimates/transcribe", {
          method: "POST",
          body: form,
        });
        adopt(result.estimate);
      });
    };
    recorder.start();
    setRecording(true);
  }
  const email = customers.find((c) => c.id === customer)?.email;
  return (
    <Modal title={id ? "Review estimate" : "New estimate"} close={close} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!id) {
              const r = await api<{ estimate: Estimate }>(
                "/api/estimates/draft",
                jsonBody("POST", { transcript: draft, customer_id: customer || null }),
              );
              adopt(r.estimate);
              return;
            }
            await api(
              "/api/estimates/" + id,
              jsonBody("PATCH", {
                summary: draft,
                total_cents: Math.round(Number(total) * 100),
                customer_id: customer || null,
              }),
            );
            const approval = await api<{ queued_email: boolean; delivery_pending?: boolean }>(
              "/api/estimates/" + id + "/approve",
              jsonBody("POST", { send_email: Boolean(email) }),
            );
            saved(
              approval.delivery_pending
                ? "Estimate approved. Retry email from the shop desk."
                : approval.queued_email
                  ? "Estimate approved and queued for email."
                  : "Estimate approved.",
            );
          });
        }}
      >
        <fieldset disabled={busy}>
          <CustomerSelect customers={customers} id={customer} setId={setCustomer} optional />
          {!id && (
            <button type="button" className="record" onClick={() => void run(toggle)}>
              {recording ? <Square /> : <Mic />}
              {recording ? "Stop and transcribe" : "Dictate job details"}
            </button>
          )}
          <label>
            {id ? "Estimate for review" : "Job details"}
            <textarea
              required
              rows={5}
              maxLength={8000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Describe the work, materials, and total price…"
            />
          </label>
          {id && (
            <>
              <label>
                Total ($)
                <input
                  type="number"
                  min="0"
                  step=".01"
                  required
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                />
              </label>
              <p className="hint">
                {email
                  ? "Approval will email " + email + "."
                  : "Approval will save this estimate without sending an email."}
              </p>
            </>
          )}
        </fieldset>
        <ErrorLine text={error} />
        <div className="form-actions">
          <button className="primary" disabled={busy || recording || !draft.trim()}>
            <FileCheck2 size={17} />
            {busy
              ? "Working…"
              : id
                ? email
                  ? "Approve and email"
                  : "Approve estimate"
                : "Review draft"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
