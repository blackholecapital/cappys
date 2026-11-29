import {
  billingAddress,
  contactName,
  serviceAddress,
  totals,
  type Line,
  type InvoiceDetails,
} from "../../shared/business";
import { customerCols, customerRecord, invoiceRecord, invoiceSelect, shopConfig } from "./business";
import { findCoupon } from "./checkoutAdmin";
import { merchantPair, clientFor } from "./merchant";
import Stripe from "stripe";
import { error, InputError, json, readJson } from "./http";
import { isoDate, validAmount } from "../../shared/model";

type Kind = "invoice" | "recurring";
type Session = {
  entity_id: string;
  kind: Kind;
  attempt: string;
  session_id: string | null;
  checkout_url: string | null;
  state: string;
  created_at: number;
  parameters: string;
  promo_code: string;
  discount_cents: number;
};
type RecordForCheckout = {
  id: string;
  customer_id: string;
  email: string | null;
  amount_cents: number;
  description: string;
  status: string;
  interval: string | null;
  next_bill_at: string | null;
  stripe_subscription_id?: string | null;
  coupon_code: string;
  tax_cents: number;
};
const paymentSetup = () =>
  error(
    "Card processing is awaiting connection in Settings → PayMe checkout. The shop can still record an offline payment.",
    503,
  );
const publicReturn = "/payments/return";
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
export async function listInvoices(env: Env) {
  const rows = await env.DB.prepare(
    invoiceSelect + " ORDER BY i.status,coalesce(i.due_date,'9999'),i.reference",
  ).all();
  return json({ invoices: rows.results.map(invoiceRecord) });
}
export async function createInvoice(request: Request, env: Env) {
  const input = await readJson<{
    id?: string;
    customer_id?: string;
    description?: string;
    amount_cents?: number;
    due_date?: string;
    lines?: Line[];
    coupon_code?: string;
    po?: string;
    notes?: string;
    tax_cents?: number;
  }>(request);
  if (
    !input.customer_id ||
    (input.due_date && !isoDate(input.due_date)) ||
    (input.id && !/^[\da-f-]{36}$/i.test(input.id))
  )
    return error("Check the customer, invoice request and due date.");
  const source =
    input.lines === undefined
      ? [{ description: input.description, qty: 1, unit_cents: input.amount_cents }]
      : input.lines;
  if (!Array.isArray(source) || source.length < 1 || source.length > 60)
    return error("Enter between 1 and 60 invoice lines.");
  const lines: Line[] = [];
  for (const line of source) {
    if (
      !line ||
      typeof line.description !== "string" ||
      !line.description.trim() ||
      line.description.length > 1200 ||
      typeof line.qty !== "number" ||
      !Number.isFinite(line.qty) ||
      line.qty <= 0 ||
      line.qty > 99999 ||
      Math.abs(line.qty * 100 - Math.round(line.qty * 100)) > 0.000001 ||
      !Number.isSafeInteger(line.unit_cents) ||
      line.unit_cents! < 0 ||
      line.unit_cents! > 99999999
    )
      return error("Each line needs a description, positive quantity and a valid unit price.");
    lines.push({
      description: line.description.trim(),
      qty: line.qty,
      unit_cents: line.unit_cents!,
    });
  }
  const subtotal = totals(lines).subtotal,
    tax = input.tax_cents ?? 0,
    gross = subtotal + tax;
  if (!Number.isSafeInteger(tax) || tax < 0 || !validAmount(subtotal) || !validAmount(gross))
    return error("Check the invoice subtotal and tax.");
  if (
    [input.po, input.notes, input.coupon_code].some(
      (v) => v != null && (typeof v !== "string" || v.length > 1000),
    )
  )
    return error("Use shorter invoice notes and references.");
  const code = (input.coupon_code || "").trim().toUpperCase(),
    id = input.id || crypto.randomUUID(),
    reference = "CE-" + id.slice(0, 8).toUpperCase();
  const po = input.po?.trim() || "",
    notes = input.notes?.trim() || "",
    due = input.due_date || null,
    lineJson = JSON.stringify(lines);
  const same = async () => {
    const prev = await env.DB.prepare(
      "SELECT customer_id,amount_cents,due_date,lines_json,details_json,reference FROM invoices WHERE id=?",
    )
      .bind(id)
      .first<{
        customer_id: string;
        amount_cents: number;
        due_date: string | null;
        lines_json: string;
        details_json: string;
        reference: string;
      }>();
    if (!prev) return null;
    const d = JSON.parse(prev.details_json);
    return prev.customer_id === input.customer_id &&
      prev.amount_cents === gross &&
      prev.due_date === due &&
      prev.lines_json === lineJson &&
      d.issued_coupon === code &&
      d.po === po &&
      d.notes === notes &&
      d.tax_cents === tax
      ? json({ id, reference: prev.reference }, 200)
      : error("This invoice request was already saved with different details.", 409);
  };
  const prior = await same();
  if (prior) return prior;
  const row = await env.DB.prepare("SELECT " + customerCols + " FROM customers WHERE id=?")
    .bind(input.customer_id)
    .first();
  if (!row) return error("Customer not found.", 404);
  const c = customerRecord(row),
    { config } = await shopConfig(env);
  if (code && !config.coupons) return error("Coupon entry is disabled in checkout settings.");
  const promo = code ? await findCoupon(env, code, subtotal) : null;
  if (promo && !promo.discount) return error("The coupon does not reduce this invoice.");
  const discount = promo?.discount || 0;
  const details: InvoiceDetails & { issued_coupon: string } = {
    customer: c.name,
    company: c.profile?.company,
    contact: contactName(c.profile),
    address: billingAddress(c),
    service: serviceAddress(c),
    email: c.profile?.billing_email || c.email || "",
    po,
    notes,
    tax_cents: tax,
    issued_coupon: code,
    shop: {
      shop_name: config.shop_name,
      email: config.email,
      phone: config.phone,
      address: config.address,
      footer: config.footer,
    },
  };
  const tx = [
    env.DB.prepare(
      `INSERT INTO invoices(id,customer_id,reference,description,amount_cents,due_date,lines_json,details_json,discount_cents,coupon_code,status,paid_at,payment_method)
    VALUES(?,?,?,?,?,?,?,?,?,?,CASE WHEN ?=0 THEN 'paid' ELSE 'open' END,CASE WHEN ?=0 THEN CURRENT_TIMESTAMP END,CASE WHEN ?=0 THEN 'coupon' END)`,
    ).bind(
      id,
      c.id,
      reference,
      lines[0].description + (lines.length > 1 ? " + " + (lines.length - 1) + " more" : ""),
      gross,
      due,
      lineJson,
      JSON.stringify(details),
      discount,
      code,
      gross - discount,
      gross - discount,
      gross - discount,
    ),
  ];
  if (promo)
    tx.push(
      env.DB.prepare(
        "INSERT INTO payme_redemptions(entity_id,coupon_id,revision,discount_cents,attempt,state) VALUES(?,?,?,?, 'issued','used')",
      ).bind(id, promo.coupon.id, promo.coupon.revision, discount),
    );
  try {
    await env.DB.batch(tx);
  } catch (e) {
    const replay = await same();
    if (replay) return replay;
    if (/Coupon changed/.test(String(e)))
      return error("The coupon changed or reached its limit.", 409);
    throw e;
  }
  return json({ id, reference }, 201);
}
export async function recordPayment(request: Request, env: Env, id: string) {
  const input = await readJson<{ method?: string }>(request);
  if (!["cash", "check", "bank transfer"].includes(input.method || ""))
    return error("Choose the payment method you received.");
  const updated = await env.DB.prepare(
    `UPDATE invoices SET status='paid',paid_at=CURRENT_TIMESTAMP,payment_method=? WHERE id=? AND status='open'
    AND NOT EXISTS (SELECT 1 FROM checkout_sessions WHERE entity_id=? AND state IN ('creating','open'))`,
  )
    .bind(input.method, id, id)
    .run();
  return updated.meta.changes
    ? json({ id, status: "paid" })
    : error(
        "Refresh this invoice. It is already paid, missing, or has an open checkout link. Close that link before recording payment.",
        409,
      );
}
export async function checkoutRecord(env: Env, id: string, kind: Kind) {
  const selects =
    kind === "invoice"
      ? "SELECT i.id,i.customer_id,coalesce(nullif(json_extract(i.details_json,'$.email'),''),nullif(json_extract(c.profile_json,'$.billing_email'),''),c.email) email,i.coupon_code,coalesce(json_extract(i.details_json,'$.tax_cents'),0) tax_cents,(i.amount_cents-i.discount_cents-i.opening_credit_cents) amount_cents,i.reference || ' · ' || i.description description,i.status,NULL interval,NULL next_bill_at FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.id=?"
      : "SELECT r.id,r.customer_id,coalesce(nullif(json_extract(c.profile_json,'$.billing_email'),''),c.email) email,'' coupon_code,0 tax_cents,r.amount_cents,coalesce(nullif(r.plan_name,''),'Cappy’s Electrical service') description,r.status,r.interval,r.next_bill_at,r.stripe_subscription_id FROM recurring_billing r JOIN customers c ON c.id=r.customer_id WHERE r.id=?";
  return env.DB.prepare(selects).bind(id).first<RecordForCheckout>();
}
function priceData(
  amount: number,
  interval: string | null,
  description: string,
): Stripe.Checkout.SessionCreateParams.LineItem.PriceData {
  const freq: Record<string, "week" | "month" | "year"> = {
    weekly: "week",
    monthly: "month",
    quarterly: "month",
    "6_months": "month",
    yearly: "year",
  };
  return {
    currency: "usd",
    unit_amount: amount,
    product_data: { name: description.slice(0, 127) },
    ...(interval
      ? {
          recurring: {
            interval: freq[interval],
            interval_count: interval === "quarterly" ? 3 : interval === "6_months" ? 6 : 1,
          },
        }
      : {}),
  };
}
export async function startCheckout(
  env: Env,
  id: string,
  kind: Kind,
  requestedCode = "",
  returnToken = "",
) {
  const { config } = await shopConfig(env);
  const code = requestedCode.trim().toUpperCase();
  if (code.length > 40) return error("Check the coupon code.");

  const r = await checkoutRecord(env, id, kind);
  if (!r) return error("Bill not found.", 404);
  if (!(kind === "invoice" ? r.status === "open" : ["pending", "setup_pending"].includes(r.status)))
    return error("This bill cannot start another checkout.", 409);
  if (
    kind === "recurring" &&
    (r.stripe_subscription_id ||
      (r.status === "setup_pending" &&
        !(await env.DB.prepare("SELECT 1 FROM checkout_sessions WHERE entity_id=?")
          .bind(id)
          .first())))
  )
    return error(
      "Reconcile the previous authorization in Cappy’s Stripe account before creating a new link.",
      409,
    );
  if (kind === "recurring" && !r.email)
    return error("Add the customer’s email before starting autopay.");
  const now = Math.floor(Date.now() / 1000),
    attempt = crypto.randomUUID();
  const prior = await env.DB.prepare(
    "SELECT * FROM checkout_sessions WHERE entity_id=? AND state IN ('open','creating')",
  )
    .bind(id)
    .first<Session>();
  if (prior && prior.promo_code !== code)
    return error(
      "An existing payment link uses different terms. Ask the shop to close it first.",
      409,
    );
  if (code && !prior && (!config.coupons || r.coupon_code))
    return error("This bill cannot apply an additional coupon.", 409);
  const promo =
    code && !prior ? await findCoupon(env, code, Math.max(0, r.amount_cents - r.tax_cents)) : null;
  const discount = prior?.discount_cents ?? promo?.discount ?? 0,
    charge = r.amount_cents - discount;
  if (code && discount <= 0) return error("This coupon does not reduce the bill.");
  if (kind === "invoice" && charge === 0 && promo) {
    return redeemFree(env, id, r.amount_cents, promo, code, returnToken);
  }
  const pair = await merchantPair(env);
  if (!pair || !config.cards) return paymentSetup();
  const meta = { tenant: env.TENANT_ID, kind, entity_id: id, attempt };
  const first = r.next_bill_at ? Date.parse(r.next_bill_at + "T12:00:00Z") / 1000 : 0;
  const returning = env.ALLOWED_ORIGIN + (returnToken ? "/#pay/" + returnToken : publicReturn);
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: kind === "invoice" ? "payment" : "subscription",
    success_url: returning,
    cancel_url: returnToken ? returning : returning + "?cancelled=1",
    client_reference_id: id,
    metadata: meta,
    customer_email: r.email || undefined,
    payment_method_types: ["card"],
    line_items: [
      {
        quantity: 1,
        price_data: priceData(charge, kind === "recurring" ? r.interval : null, r.description),
      },
    ],
  };
  if (kind === "recurring") {
    if (r.next_bill_at && r.next_bill_at < new Date().toISOString().slice(0, 10))
      return error("Choose a current or future first bill date before starting autopay.");
    params.subscription_data = {
      metadata: meta,
      ...(first >= now + 172800
        ? { trial_end: first }
        : first > now
          ? { billing_cycle_anchor: first, proration_behavior: "none" as const }
          : {}),
    };
  }
  const db = env.DB,
    stripe = clientFor(pair.key);
  const table = kind === "invoice" ? "invoices" : "recurring_billing";
  const unchanged =
    kind === "invoice"
      ? "amount_cents-opening_credit_cents-discount_cents=?"
      : "amount_cents=? AND interval=? AND coalesce(next_bill_at,'')=?";
  const terms =
    kind === "invoice" ? [r.amount_cents] : [r.amount_cents, r.interval, r.next_bill_at || ""];
  // Acquire the charge intent against the current bill in the same SQL statement.
  const acquire = db
    .prepare(
      `INSERT INTO checkout_sessions(entity_id,kind,attempt,parameters,created_at,promo_code,discount_cents)
    SELECT ?,?,?,?,?,?,? WHERE (?='' OR EXISTS(SELECT 1 FROM payme_links WHERE entity_id=? AND token=?)) AND EXISTS(SELECT 1 FROM ${table} WHERE id=? AND status=? AND ${unchanged})
    ON CONFLICT(entity_id) DO UPDATE SET attempt=excluded.attempt,parameters=excluded.parameters,created_at=excluded.created_at,
    promo_code=excluded.promo_code,discount_cents=excluded.discount_cents,session_id=NULL,checkout_url=NULL,state='creating' WHERE checkout_sessions.state='expired'`,
    )
    .bind(
      id,
      kind,
      attempt,
      JSON.stringify(params),
      now,
      code,
      discount,
      returnToken,
      id,
      returnToken,
      id,
      r.status,
      ...terms,
    );
  const reservations = [acquire];
  if (promo)
    reservations.push(
      db
        .prepare(
          `INSERT INTO payme_redemptions(entity_id,coupon_id,revision,discount_cents,attempt,state)
    SELECT ?,?,?,?,?,'held' WHERE EXISTS(SELECT 1 FROM checkout_sessions WHERE entity_id=? AND attempt=?)`,
        )
        .bind(id, promo.coupon.id, promo.coupon.revision, discount, attempt, id, attempt),
    );
  try {
    await db.batch(reservations);
  } catch (e) {
    if (/Coupon changed/.test(String(e)))
      return error("The coupon changed or reached its limit.", 409);
    throw e;
  }
  const session = await db
    .prepare("SELECT * FROM checkout_sessions WHERE entity_id=?")
    .bind(id)
    .first<Session>();
  if (session && session.promo_code !== code)
    return error("A checkout with different terms is already open.", 409);
  if (!session) return error("The bill changed. Refresh and review it.", 409);
  if (session.state === "complete") return error("This checkout has been completed.", 409);
  if (!session.session_id && now - session.created_at > 23 * 3600)
    return error(
      "The prior checkout result needs reconciliation in Stripe before a new link can be made.",
      409,
    );
  if (session.state === "expired")
    return error("The bill changed. Refresh it before starting checkout.", 409);
  let checkout: Stripe.Checkout.Session;
  try {
    checkout = session.session_id
      ? await stripe.checkout.sessions.retrieve(session.session_id)
      : await stripe.checkout.sessions.create(JSON.parse(session.parameters), {
          idempotencyKey: session.attempt,
        });
  } catch (cause) {
    if (
      !session.session_id &&
      cause instanceof Stripe.errors.StripeInvalidRequestError &&
      cause.statusCode === 400 &&
      !String(cause.code).includes("idempotency")
    ) {
      await expireLocal(env, id, session.attempt);
      return error(
        "Stripe could not create the link. Review the amount, customer email and first bill date.",
        422,
      );
    }
    throw cause;
  }
  if (checkout.status === "expired") {
    await expireLocal(env, id, session.attempt);
    return error("The old link expired. Select Create link again for a fresh one.", 409);
  }
  if (checkout.status !== "open" || !checkout.url)
    return error("Checkout completed. Waiting for the signed Stripe receipt.", 409);
  const batch = [
    db
      .prepare(
        "UPDATE checkout_sessions SET state='open',session_id=?,checkout_url=?,expires_at=? WHERE entity_id=? AND attempt=? AND state IN ('creating','open')",
      )
      .bind(checkout.id, checkout.url, checkout.expires_at, id, session.attempt),
  ];
  if (kind === "recurring")
    batch.push(
      db
        .prepare(
          "UPDATE recurring_billing SET status='setup_pending' WHERE id=? AND status='pending' AND EXISTS(SELECT 1 FROM checkout_sessions WHERE entity_id=? AND attempt=? AND state='open')",
        )
        .bind(id, id, session.attempt),
    );
  const outcome = await db.batch(batch);
  if (!outcome[0].meta.changes) return error("The checkout changed. Refresh the bill.", 409);
  return json({ url: checkout.url, status: kind === "invoice" ? "open" : "setup_pending" });
}
async function expireLocal(env: Env, id: string, attempt: string) {
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE checkout_sessions SET state='expired',checkout_url=NULL WHERE entity_id=? AND attempt=? AND state IN ('creating','open')",
    ).bind(id, attempt),
    env.DB.prepare(
      "UPDATE recurring_billing SET status='pending' WHERE id=? AND status='setup_pending' AND EXISTS(SELECT 1 FROM checkout_sessions WHERE entity_id=? AND attempt=? AND state='expired')",
    ).bind(id, id, attempt),
    env.DB.prepare(
      "DELETE FROM payme_redemptions WHERE entity_id=? AND attempt=? AND state='held' AND EXISTS(SELECT 1 FROM checkout_sessions WHERE entity_id=? AND attempt=? AND state='expired')",
    ).bind(id, attempt, id, attempt),
  ]);
}
export async function closeCheckout(env: Env, id: string) {
  const s = await env.DB.prepare(
    "SELECT * FROM checkout_sessions WHERE entity_id=? AND state IN ('creating','open')",
  )
    .bind(id)
    .first<Session>();
  if (!s) return json({ closed: true });
  const pair = await merchantPair(env);
  if (!pair) return paymentSetup();
  if (!s.session_id) return error("Reopen the checkout link first to reconcile its creation.", 409);
  const stripe = clientFor(pair.key),
    existing = await stripe.checkout.sessions.retrieve(s.session_id);
  if (existing.status === "complete")
    return error("The customer completed checkout. Wait for the payment receipt.", 409);
  if (existing.status === "open") await stripe.checkout.sessions.expire(s.session_id);
  await expireLocal(env, id, s.attempt);
  return json({ closed: true });
}
export async function changeCollection(env: Env, id: string, providerId: string, status: string) {
  const pair = await merchantPair(env);
  if (!pair) return paymentSetup();
  const stripe = clientFor(pair.key);
  const sub = await stripe.subscriptions.retrieve(providerId);
  if (sub.metadata.tenant !== env.TENANT_ID || sub.metadata.entity_id !== id)
    return error("This subscription needs to be reconciled with Cappy’s Stripe account.", 409);
  await stripe.subscriptions.update(providerId, {
    pause_collection: status === "paused" ? { behavior: "void" } : "",
  });
  return null;
}
export async function stripeWebhook(request: Request, env: Env) {
  const pair = await merchantPair(env);
  if (!pair) return paymentSetup();
  const stripe = clientFor(pair.key);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await request.text(),
      request.headers.get("stripe-signature") || "",
      pair.webhook,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    return error("Invalid Stripe signature.", 400);
  }
  const db = env.DB;
  if (
    event.type === "checkout.session.expired" ||
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const s = event.data.object,
      m = s.metadata;
    if (m?.tenant !== env.TENANT_ID) return json({ received: true });
    const row = await db
      .prepare(
        "SELECT * FROM checkout_sessions WHERE entity_id=? AND kind=? AND attempt=? AND (session_id IS NULL OR session_id=?)",
      )
      .bind(m.entity_id, m.kind, m.attempt, s.id)
      .first<Session>();
    if (!row) return json({ received: true });
    if (event.type === "checkout.session.expired") await expireLocal(env, m.entity_id, row.attempt);
    else {
      if (row.kind === "invoice") {
        if (s.mode !== "payment" || s.currency !== "usd" || s.payment_status !== "paid")
          return json({ received: true });
        const quoted = JSON.parse(row.parameters).line_items?.[0]?.price_data?.unit_amount;
        if (!Number.isSafeInteger(quoted) || quoted !== s.amount_total)
          return error("Payment total did not match this checkout.", 409);
      }
      if (
        row.kind === "recurring" &&
        (s.mode !== "subscription" || typeof s.subscription !== "string")
      )
        return error("The authorization did not match this schedule.", 409);
      const statements = [
        db
          .prepare(
            "UPDATE payme_redemptions SET state='used' WHERE entity_id=? AND attempt=? AND state='held'",
          )
          .bind(m.entity_id, row.attempt),
        db
          .prepare(
            "UPDATE checkout_sessions SET state='complete',session_id=?,checkout_url=NULL WHERE entity_id=? AND attempt=?",
          )
          .bind(s.id, m.entity_id, row.attempt),
      ];
      if (
        row.kind === "invoice" &&
        s.mode === "payment" &&
        s.payment_status === "paid" &&
        s.currency === "usd"
      )
        statements.push(
          db
            .prepare(
              "UPDATE invoices SET status='paid',paid_at=?,payment_method='card',discount_cents=discount_cents+?,coupon_code=CASE WHEN ?<>'' THEN ? ELSE coupon_code END WHERE id=? AND status='open' AND amount_cents-opening_credit_cents-discount_cents-?=?",
            )
            .bind(
              iso(event.created),
              row.discount_cents,
              row.promo_code,
              row.promo_code,
              m.entity_id,
              row.discount_cents,
              s.amount_total,
            ),
        );
      if (
        row.kind === "recurring" &&
        s.mode === "subscription" &&
        typeof s.subscription === "string"
      ) {
        const sub = await stripe.subscriptions.retrieve(s.subscription);
        if (
          sub.metadata.tenant !== env.TENANT_ID ||
          sub.metadata.entity_id !== m.entity_id ||
          sub.metadata.attempt !== row.attempt
        )
          return error("The subscription did not match the authorization.", 409);
        statements.push(...subscriptionUpdates(env, sub));
      }
      await db.batch(statements);
    }
  } else if (
    event.type === "customer.subscription.updated" ||
    event.type === "customer.subscription.deleted"
  ) {
    const obj = event.data.object;
    if (obj.metadata.tenant === env.TENANT_ID && obj.metadata.entity_id) {
      const current =
        event.type === "customer.subscription.deleted"
          ? obj
          : await stripe.subscriptions.retrieve(obj.id);
      const updates = subscriptionUpdates(env, current);
      if (updates.length) await db.batch(updates);
    }
  } else if (event.type === "invoice.paid") {
    const bill = event.data.object,
      m = bill.parent?.subscription_details?.metadata;
    if (
      m?.tenant === env.TENANT_ID &&
      m.entity_id &&
      bill.currency === "usd" &&
      bill.amount_paid > 0
    )
      await db
        .prepare(
          "INSERT INTO subscription_receipts(provider_invoice,billing_id,amount_cents,paid_at) SELECT ?,id,?,? FROM recurring_billing WHERE id=? ON CONFLICT(provider_invoice) DO NOTHING",
        )
        .bind(
          bill.id,
          bill.amount_paid,
          iso(bill.status_transitions.paid_at || event.created),
          m.entity_id,
        )
        .run();
  }
  return json({ received: true });
}
function subscriptionUpdates(env: Env, sub: Stripe.Subscription) {
  const id = sub.metadata.entity_id,
    attempt = sub.metadata.attempt,
    end = sub.items.data[0]?.current_period_end;
  if (!id || !attempt) return [];
  const status =
    sub.status === "canceled"
      ? "canceled"
      : sub.pause_collection
        ? "paused"
        : sub.status === "trialing"
          ? "active"
          : sub.status;
  const price = sub.items.data.length === 1 ? sub.items.data[0].price : null;
  const cadence = price?.recurring,
    terms =
      cadence &&
      ({ week: "weekly", month: "monthly", year: "yearly" } as Record<string, string>)[
        cadence.interval
      ];
  const interval =
    cadence?.interval === "month" && cadence.interval_count === 6
      ? "6_months"
      : cadence?.interval === "month" && cadence.interval_count === 3
        ? "quarterly"
        : cadence?.interval_count === 1
          ? terms
          : null;
  const amount =
    price?.currency === "usd" &&
    (validAmount(price.unit_amount) || price.unit_amount === 0) &&
    interval
      ? price.unit_amount
      : null;
  return [
    env.DB.prepare(
      `UPDATE recurring_billing SET status=?,stripe_subscription_id=?,next_bill_at=?,amount_cents=coalesce(?,amount_cents),interval=coalesce(?,interval),updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND (stripe_subscription_id=? OR (stripe_subscription_id IS NULL AND EXISTS
      (SELECT 1 FROM checkout_sessions WHERE entity_id=? AND attempt=?)))`,
    ).bind(
      status,
      sub.id,
      end ? iso(end).slice(0, 10) : null,
      amount,
      amount !== null ? interval : null,
      id,
      sub.id,
      id,
      attempt,
    ),
    env.DB.prepare(
      "UPDATE customers SET billing_status=?,amount_cents=coalesce(?,amount_cents) WHERE id=(SELECT customer_id FROM recurring_billing WHERE id=? AND stripe_subscription_id=?)",
    ).bind(status, amount, id, sub.id),
  ];
}

async function redeemFree(
  env: Env,
  id: string,
  balance: number,
  promo: Awaited<ReturnType<typeof findCoupon>>,
  code: string,
  token: string,
) {
  const attempt = crypto.randomUUID();
  try {
    const result = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO payme_redemptions(entity_id,coupon_id,revision,discount_cents,attempt,state)
      SELECT ?,?,?,?,?,'used' WHERE (?='' OR EXISTS(SELECT 1 FROM payme_links WHERE entity_id=? AND token=?)) AND EXISTS(SELECT 1 FROM invoices WHERE id=? AND status='open' AND coupon_code='' AND amount_cents-opening_credit_cents-discount_cents=?)
      AND NOT EXISTS(SELECT 1 FROM checkout_sessions WHERE entity_id=? AND state IN ('open','creating','complete'))`,
      ).bind(
        id,
        promo.coupon.id,
        promo.coupon.revision,
        balance,
        attempt,
        token,
        id,
        token,
        id,
        balance,
        id,
      ),
      env.DB.prepare(
        `UPDATE invoices SET discount_cents=discount_cents+?,coupon_code=?,status='paid',paid_at=CURRENT_TIMESTAMP,payment_method='coupon'
      WHERE id=? AND status='open' AND EXISTS(SELECT 1 FROM payme_redemptions WHERE entity_id=? AND attempt=?)`,
      ).bind(balance, code, id, id, attempt),
    ]);
    return result[1].meta.changes
      ? json({ settled: true })
      : error("The invoice changed. Refresh the payment request.", 409);
  } catch (e) {
    if (/coupon|unique constraint/i.test(String(e)))
      return error("The coupon or invoice changed. Refresh the payment request.", 409);
    throw e;
  }
}
