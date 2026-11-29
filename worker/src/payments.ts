import Stripe from "stripe";
import { error, json, readJson } from "./http";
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
};
const key = (env: Env, name: string) =>
  typeof Reflect.get(env, name) === "string" ? String(Reflect.get(env, name)) : "";
export const paymentsConfigured = (env: Env) =>
  Boolean(key(env, "CAPPYS_STRIPE_SECRET_KEY") && key(env, "CAPPYS_STRIPE_WEBHOOK_SECRET"));
const stripeClient = (env: Env) =>
  new Stripe(key(env, "CAPPYS_STRIPE_SECRET_KEY"), {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 1,
    timeout: 6500,
  });
const paymentSetup = () =>
  error(
    "Add Cappy’s Stripe account key and webhook signing secret before sharing a checkout link.",
    503,
  );
const publicReturn = "/payments/return";
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
export async function listInvoices(env: Env) {
  const rows = await env.DB.prepare(
    "SELECT i.*,c.name customer_name FROM invoices i JOIN customers c ON c.id=i.customer_id ORDER BY i.status,coalesce(i.due_date,'9999'),i.reference",
  ).all();
  return json({ invoices: rows.results });
}
export async function createInvoice(request: Request, env: Env) {
  const input = await readJson<{
    id?: string;
    customer_id?: string;
    description?: string;
    amount_cents?: number;
    due_date?: string;
  }>(request);
  if (
    !input.customer_id ||
    typeof input.description !== "string" ||
    !input.description.trim() ||
    input.description.length > 1200 ||
    !validAmount(input.amount_cents)
  )
    return error("Choose a customer, description and positive invoice amount.");
  if (input.due_date && !isoDate(input.due_date)) return error("Choose a valid due date.");
  if (
    !(await env.DB.prepare("SELECT id FROM customers WHERE id=?").bind(input.customer_id).first())
  )
    return error("Customer not found.", 404);
  if (input.id && !/^[\da-f-]{36}$/i.test(input.id)) return error("Invalid invoice request.");
  const id = input.id || crypto.randomUUID(),
    reference = "CE-" + id.slice(0, 8).toUpperCase();
  await env.DB.prepare(
    "INSERT INTO invoices(id,customer_id,reference,description,amount_cents,due_date) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
  )
    .bind(
      id,
      input.customer_id,
      reference,
      input.description.trim(),
      input.amount_cents,
      input.due_date || null,
    )
    .run();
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
async function checkoutRecord(env: Env, id: string, kind: Kind) {
  const selects =
    kind === "invoice"
      ? "SELECT i.id,i.customer_id,c.email,(i.amount_cents-i.opening_credit_cents) amount_cents,i.reference || ' · ' || i.description description,i.status,NULL interval,NULL next_bill_at FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.id=?"
      : "SELECT r.id,r.customer_id,c.email,r.amount_cents,'Cappy’s Electrical service' description,r.status,r.interval,r.next_bill_at,r.stripe_subscription_id FROM recurring_billing r JOIN customers c ON c.id=r.customer_id WHERE r.id=?";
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
    yearly: "year",
  };
  return {
    currency: "usd",
    unit_amount: amount,
    product_data: { name: description.slice(0, 127) },
    ...(interval
      ? {
          recurring: { interval: freq[interval], interval_count: interval === "quarterly" ? 3 : 1 },
        }
      : {}),
  };
}
export async function startCheckout(env: Env, id: string, kind: Kind) {
  if (!paymentsConfigured(env)) return paymentSetup();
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
  const meta = { tenant: env.TENANT_ID, kind, entity_id: id, attempt };
  const first = r.next_bill_at ? Date.parse(r.next_bill_at + "T12:00:00Z") / 1000 : 0;
  const returning = env.ALLOWED_ORIGIN + publicReturn;
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: kind === "invoice" ? "payment" : "subscription",
    success_url: returning,
    cancel_url: returning + "?cancelled=1",
    client_reference_id: id,
    metadata: meta,
    customer_email: r.email || undefined,
    payment_method_types: ["card"],
    line_items: [
      {
        quantity: 1,
        price_data: priceData(
          r.amount_cents,
          kind === "recurring" ? r.interval : null,
          r.description,
        ),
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
    stripe = stripeClient(env);
  const table = kind === "invoice" ? "invoices" : "recurring_billing";
  const unchanged =
    kind === "invoice"
      ? "amount_cents-opening_credit_cents=?"
      : "amount_cents=? AND interval=? AND coalesce(next_bill_at,'')=?";
  const terms =
    kind === "invoice" ? [r.amount_cents] : [r.amount_cents, r.interval, r.next_bill_at || ""];
  // Acquire the charge intent against the current bill in the same SQL statement.
  await db
    .prepare(
      `INSERT INTO checkout_sessions(entity_id,kind,attempt,parameters,created_at)
    SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ${table} WHERE id=? AND status=? AND ${unchanged})
    ON CONFLICT(entity_id) DO UPDATE SET attempt=excluded.attempt,parameters=excluded.parameters,created_at=excluded.created_at,
    session_id=NULL,checkout_url=NULL,state='creating' WHERE checkout_sessions.state='expired'`,
    )
    .bind(id, kind, attempt, JSON.stringify(params), now, id, r.status, ...terms)
    .run();
  const session = await db
    .prepare("SELECT * FROM checkout_sessions WHERE entity_id=?")
    .bind(id)
    .first<Session>();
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
  ]);
}
export async function closeCheckout(env: Env, id: string) {
  const s = await env.DB.prepare(
    "SELECT * FROM checkout_sessions WHERE entity_id=? AND state IN ('creating','open')",
  )
    .bind(id)
    .first<Session>();
  if (!s) return json({ closed: true });
  if (!paymentsConfigured(env)) return paymentSetup();
  if (!s.session_id) return error("Reopen the checkout link first to reconcile its creation.", 409);
  const stripe = stripeClient(env),
    existing = await stripe.checkout.sessions.retrieve(s.session_id);
  if (existing.status === "complete")
    return error("The customer completed checkout. Wait for the payment receipt.", 409);
  if (existing.status === "open") await stripe.checkout.sessions.expire(s.session_id);
  await expireLocal(env, id, s.attempt);
  return json({ closed: true });
}
export async function changeCollection(env: Env, id: string, providerId: string, status: string) {
  if (!paymentsConfigured(env)) return paymentSetup();
  const stripe = stripeClient(env);
  const sub = await stripe.subscriptions.retrieve(providerId);
  if (sub.metadata.tenant !== env.TENANT_ID || sub.metadata.entity_id !== id)
    return error("This subscription needs to be reconciled with Cappy’s Stripe account.", 409);
  await stripe.subscriptions.update(providerId, {
    pause_collection: status === "paused" ? { behavior: "void" } : "",
  });
  return null;
}
export async function stripeWebhook(request: Request, env: Env) {
  if (!paymentsConfigured(env)) return paymentSetup();
  const stripe = stripeClient(env);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await request.text(),
      request.headers.get("stripe-signature") || "",
      key(env, "CAPPYS_STRIPE_WEBHOOK_SECRET"),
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
      const statements = [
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
              "UPDATE invoices SET status='paid',paid_at=?,payment_method='card' WHERE id=? AND status='open' AND amount_cents-opening_credit_cents=?",
            )
            .bind(iso(event.created), m.entity_id, s.amount_total),
        );
      if (
        row.kind === "recurring" &&
        s.mode === "subscription" &&
        typeof s.subscription === "string"
      ) {
        const sub = await stripe.subscriptions.retrieve(s.subscription);
        if (sub.metadata.tenant === env.TENANT_ID && sub.metadata.entity_id === m.entity_id)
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
    cadence?.interval === "month" && cadence.interval_count === 3
      ? "quarterly"
      : cadence?.interval_count === 1
        ? terms
        : null;
  const amount =
    price?.currency === "usd" && validAmount(price.unit_amount) && interval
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
      amount ? interval : null,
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
