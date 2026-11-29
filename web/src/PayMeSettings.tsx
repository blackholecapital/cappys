import { useState } from "react";
import {
  CreditCard,
  TicketPercent,
  Repeat2,
  SlidersHorizontal,
  Pencil,
  Plus,
  Link,
  Check,
} from "lucide-react";
import {
  cadence,
  cadenceLabels,
  fromDecimal,
  type Engine,
  type CheckoutConfig,
  type Offer,
  type Coupon,
} from "../../shared/business";
import { api, jsonBody, ErrorLine, money, useAction, Modal } from "./ui";
type Saved = () => void;
type Tab = "Checkout" | "Coupons" | "Recurring plans" | "Processor";
const tabs = [
  { name: "Checkout", Icon: SlidersHorizontal },
  { name: "Coupons", Icon: TicketPercent },
  { name: "Recurring plans", Icon: Repeat2 },
  { name: "Processor", Icon: CreditCard },
] as const;
export function PayMeSettings({
  engine,
  changed,
  createSchedule,
}: {
  engine: Engine;
  changed: Saved;
  createSchedule: () => void;
}) {
  const [tab, setTab] = useState<Tab>("Checkout");
  return (
    <section id="payme-settings" className="panel engine-panel">
      <div className="section-head">
        <h2>
          <CreditCard />
          PayMe checkout
        </h2>
        <span className="engine-state">
          {engine.processor.ready
            ? engine.processor.mode === "test"
              ? "Test processor"
              : "Processor connected"
            : "Offline payments available"}
        </span>
      </div>
      <nav className="engine-tabs" aria-label="PayMe settings">
        {tabs.map(({ name, Icon }) => (
          <button type="button" key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>
            <Icon size={17} />
            {name}
          </button>
        ))}
      </nav>
      {tab === "Checkout" && <Preferences key={engine.version} engine={engine} changed={changed} />}
      {tab === "Coupons" && (
        <Catalog engine={engine} changed={changed} kind="coupon" key="coupons" />
      )}
      {tab === "Recurring plans" && (
        <>
          <Catalog engine={engine} changed={changed} kind="offer" key="offers" />
          <button className="link-btn" onClick={createSchedule}>
            <Repeat2 size={16} />
            Set up recurring billing for a customer
          </button>
        </>
      )}
      {tab === "Processor" && <Processor engine={engine} changed={changed} />}
    </section>
  );
}
function Preferences({ engine, changed }: { engine: Engine; changed: Saved }) {
  const [cfg, set] = useState(engine.config),
    { busy, error, run } = useAction();
  const field = (k: keyof CheckoutConfig, label: string, type = "text") => (
    <label>
      {label}
      <input
        type={type}
        required={k === "shop_name"}
        value={String(cfg[k])}
        maxLength={250}
        onChange={(e) => set({ ...cfg, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <form
      className="engine-form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await api(
            "/api/checkout/preferences",
            jsonBody("POST", { config: cfg, version: engine.version }),
          );
          changed();
        });
      }}
    >
      <div className="fields">
        {field("shop_name", "Business name on invoices")}
        {field("email", "Customer-facing email", "email")}
        {field("phone", "Shop phone", "tel")}
        {field("address", "Shop mailing address")}
        {field("footer", "Checkout footer")}
        <label>
          Payment terms (days)
          <input
            type="number"
            min={0}
            max={365}
            step={1}
            required
            value={cfg.due_days}
            onChange={(e) => set({ ...cfg, due_days: Number(e.target.value) })}
          />
        </label>
      </div>
      <label>
        Default invoice notes
        <textarea
          rows={2}
          maxLength={1000}
          value={cfg.terms}
          onChange={(e) => set({ ...cfg, terms: e.target.value })}
        />
      </label>
      <label>
        Offline payment instructions
        <textarea
          rows={2}
          maxLength={1000}
          placeholder="How customers can pay by check or bank transfer"
          value={cfg.manual}
          onChange={(e) => set({ ...cfg, manual: e.target.value })}
        />
      </label>
      <details>
        <summary>Other offline payment methods</summary>
        <div className="fields">
          {field("paypal", "PayPal handle or email")}
          {field("venmo", "Venmo handle")}
        </div>
      </details>
      <div className="option-row">
        <label className="tick-label">
          <input
            type="checkbox"
            checked={cfg.cards}
            onChange={(e) => set({ ...cfg, cards: e.target.checked })}
          />
          Offer card checkout
        </label>
        <label className="tick-label">
          <input
            type="checkbox"
            checked={cfg.coupons}
            onChange={(e) => set({ ...cfg, coupons: e.target.checked })}
          />
          Accept coupon codes
        </label>
      </div>
      <ErrorLine text={error} />
      <button className="primary" disabled={busy}>
        <Check size={16} />
        Save checkout settings
      </button>
    </form>
  );
}
function Processor({ engine, changed }: { engine: Engine; changed: Saved }) {
  const [edit, setEdit] = useState(false),
    { busy, error, run } = useAction(),
    p = engine.processor;
  return (
    <div className="engine-form">
      <h3>Card processor</h3>
      <p>
        {p.ready
          ? p.mode === "test"
            ? "Test payments are connected."
            : "Live card processing is connected."
          : "Connect the shop’s merchant account to accept cards through its PayMe checkout."}
      </p>
      <label>
        Webhook endpoint
        <input
          readOnly
          value={window.location.origin + "/payments/stripe"}
          onFocus={(e) => e.target.select()}
        />
      </label>
      {p.can_setup && !edit && (
        <button className="subtle" onClick={() => setEdit(true)}>
          <Link size={16} />
          {p.ready ? "Update connection" : "Connect processor"}
        </button>
      )}
      {edit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const el = e.currentTarget,
              v = new FormData(el);
            void run(async () => {
              await api(
                "/api/checkout/processor",
                jsonBody("POST", { key: v.get("key"), webhook: v.get("webhook") }),
              );
              el.reset();
              setEdit(false);
              changed();
            });
          }}
        >
          <label>
            Stripe merchant secret key
            <input type="password" name="key" autoComplete="off" required maxLength={240} />
          </label>
          <label>
            Webhook signing secret
            <input type="password" name="webhook" autoComplete="off" required maxLength={240} />
          </label>
          <div className="actions wrap">
            <button className="primary" disabled={busy}>
              Verify and save connection
            </button>
            <button type="button" className="subtle" onClick={() => setEdit(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <ErrorLine text={error} />
    </div>
  );
}
function Catalog({
  kind,
  engine,
  changed,
}: {
  kind: "coupon" | "offer";
  engine: Engine;
  changed: Saved;
}) {
  const [id, setId] = useState<string | null>(null);
  const coupons = kind === "coupon";
  const all = coupons ? engine.coupons : engine.offers;
  return (
    <div className="catalog">
      <div className="section-head">
        <h3>{coupons ? "Coupons" : "Recurring service plans"}</h3>
        <button className="subtle" onClick={() => setId("")}>
          <Plus size={16} />
          {coupons ? "New coupon" : "New plan"}
        </button>
      </div>
      {!all.length && (
        <p>
          {coupons
            ? "Create a code for a fixed amount or a percentage off."
            : "Save a service price and frequency to reuse for customers."}
        </p>
      )}
      {all.map((item) => (
        <button key={item.id} className="catalog-row" onClick={() => setId(item.id)}>
          <span>
            <b>{"code" in item ? item.code : item.name}</b>
            <small>
              {"code" in item
                ? (item.type === "fixed" ? money(item.value) : item.value / 100 + "%") +
                  " off · " +
                  item.uses +
                  (item.max_uses ? " / " + item.max_uses : "") +
                  " uses"
                : money(item.amount_cents) + " · " + cadence(item.interval)}
            </small>
          </span>
          <span>
            {item.active ? "Active" : "Archived"} <Pencil size={14} />
          </span>
        </button>
      ))}
      {id !== null && (
        <CatalogEditor
          kind={kind}
          item={all.find((x) => x.id === id)}
          close={() => setId(null)}
          saved={() => {
            setId(null);
            changed();
          }}
        />
      )}
    </div>
  );
}
function CatalogEditor({
  kind,
  item,
  close,
  saved,
}: {
  kind: "coupon" | "offer";
  item?: Coupon | Offer;
  close: () => void;
  saved: Saved;
}) {
  const coupon = item && "code" in item ? item : undefined,
    offer = item && "name" in item ? item : undefined,
    isCoupon = kind === "coupon";
  const { busy, error, run } = useAction(),
    [type, setType] = useState(coupon?.type || "percent");
  return (
    <Modal
      title={(item ? "Edit " : "New ") + (isCoupon ? "coupon" : "recurring plan")}
      close={close}
      busy={busy}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const body = {
            ...(item ? { id: item.id, revision: item.revision } : {}),
            active: f.has("active") ? 1 : 0,
            ...(isCoupon
              ? {
                  code: f.get("code"),
                  type,
                  value: fromDecimal(String(f.get("value"))),
                  expiry: f.get("expiry"),
                  max_uses: Number(f.get("max") || 0),
                }
              : {
                  name: f.get("name"),
                  amount_cents: fromDecimal(String(f.get("amount"))),
                  description: f.get("description"),
                  interval: f.get("interval"),
                }),
          };
          void run(async () => {
            await api("/api/checkout/" + (isCoupon ? "coupons" : "offers"), jsonBody("POST", body));
            saved();
          });
        }}
      >
        {isCoupon ? (
          <>
            <label>
              Coupon code
              <input
                name="code"
                required
                maxLength={40}
                autoCapitalize="characters"
                defaultValue={coupon?.code}
              />
            </label>
            <div className="fields">
              <label>
                Discount type
                <select
                  aria-label="Discount type"
                  value={type}
                  onChange={(e) => setType(e.target.value as Coupon["type"])}
                >
                  <option value="percent">Percentage</option>
                  <option value="fixed">Fixed amount</option>
                </select>
              </label>
              <label>
                {type === "percent" ? "Percent off" : "Amount off ($)"}
                <input
                  name="value"
                  required
                  type="number"
                  min=".01"
                  max={type === "percent" ? 100 : 999999.99}
                  step=".01"
                  defaultValue={coupon ? coupon.value / 100 : ""}
                />
              </label>
              <label>
                Expiration date
                <input name="expiry" type="date" defaultValue={coupon?.expiry} />
              </label>
              <label>
                Maximum uses
                <input
                  type="number"
                  min="1"
                  step="1"
                  name="max"
                  placeholder="Unlimited"
                  defaultValue={coupon?.max_uses || ""}
                />
              </label>
            </div>
          </>
        ) : (
          <>
            <label>
              Plan name
              <input name="name" required maxLength={120} defaultValue={offer?.name} />
            </label>
            <label>
              Description
              <textarea
                name="description"
                rows={2}
                maxLength={600}
                defaultValue={offer?.description}
              />
            </label>
            <div className="fields">
              <label>
                Price ($)
                <input
                  type="number"
                  inputMode="decimal"
                  required
                  name="amount"
                  min=".01"
                  step=".01"
                  max="999999.99"
                  defaultValue={offer ? offer.amount_cents / 100 : ""}
                />
              </label>
              <label>
                Billing frequency
                <select
                  aria-label="Billing frequency"
                  name="interval"
                  defaultValue={offer?.interval || "monthly"}
                >
                  {Object.entries(cadenceLabels).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        )}
        <label className="tick-label">
          <input
            type="checkbox"
            name="active"
            defaultChecked={item ? Boolean(item.active) : true}
          />
          Active
        </label>
        <ErrorLine text={error} />
        <div className="form-actions">
          <button type="button" className="subtle" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            Save {isCoupon ? "coupon" : "plan"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
