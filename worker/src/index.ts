import { customerCols, customerRecord, profile } from "./business";
import { engineAdmin } from "./checkoutAdmin";
import { shareLink, guestRoute } from "./guest";
import { processorState } from "./merchant";
import {
  defaultSettings as DEFAULT_SETTINGS,
  intervals,
  isoDate,
  phoneKey,
  validAmount,
  type Settings as AppSettings,
} from "../../shared/model";
import { dashboard } from "./dashboard";
import { sessionOwner, sessionRoute } from "./access";
import { importCustomers } from "./imports";
import { inbound, customerHistory, receptionList, saveAppointment } from "./reception";
import {
  changeCollection,
  closeCheckout,
  createInvoice,
  listInvoices,
  recordPayment,
  startCheckout,
  stripeWebhook,
} from "./payments";
import { corsHeaders, error, InputError, json, readJson } from "./http";
import { handleQueue } from "./jobs";
import { askRuntime, draftEstimate } from "./runtime";
import { secret } from "./secrets";

type CustomerInput = {
  profile?: Record<string, string>;
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  amount_cents?: number;
  billing_status?: string;
  notes?: string;
};
type AssistantInput = { message?: string };
type BillingInput = {
  plan_name?: string;
  offer_id?: string | null;
  customer_id?: string;
  amount_cents?: number;
  interval?: string;
  next_bill_at?: string | null;
  status?: string;
};
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env.ALLOWED_ORIGIN);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const response = await route(request, url, env, ctx);
      const headers = new Headers(response.headers);
      Object.entries(cors).forEach(([key, value]) => headers.set(key, value));
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch (cause) {
      const invalid = cause instanceof InputError;
      if (!invalid)
        console.error(
          JSON.stringify({
            event: "request_failed",
            method: request.method,
            type: cause instanceof Error ? cause.name : "Error",
          }),
        );
      const response = error(
        invalid
          ? cause.message
          : "The workspace could not complete the request. Refresh and try again.",
        invalid ? 400 : 500,
      );
      Object.entries(cors).forEach(([key, value]) => response.headers.set(key, value));
      return response;
    }
  },
  queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    return handleQueue(batch, env);
  },
} satisfies ExportedHandler<Env>;

async function route(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method === "GET" && url.pathname === "/api/health") {
    return json({
      ok: true,
      service: "cappys-api",
      tenant: env.TENANT_ID,
      time: new Date().toISOString(),
    });
  }
  if (url.pathname.startsWith("/twilio/")) return inbound(request, env, () => loadSettings(env));
  if (request.method === "POST" && url.pathname === "/payments/stripe")
    return stripeWebhook(request, env);
  if (request.method === "GET" && url.pathname === "/payments/return")
    return new Response(
      url.searchParams.has("cancelled")
        ? "Checkout closed. You can return to Cappy’s payment link when you are ready."
        : "Thank you for visiting Cappy’s Electrical. You can close this window.",
      { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } },
    );
  if (!url.pathname.startsWith("/api/")) return error("Not found", 404);
  const origin = request.headers.get("origin");
  if (
    request.method !== "GET" &&
    ((origin && origin !== env.ALLOWED_ORIGIN) ||
      request.headers.get("sec-fetch-site") === "cross-site")
  )
    return error("This action must start from the workspace.", 403);
  if (url.pathname.startsWith("/api/public/checkout/"))
    return guestRoute(request, env, url.pathname);
  if (url.pathname === "/api/session" || url.pathname.startsWith("/api/session/"))
    return sessionRoute(request, url.pathname, env);
  if (!(await sessionOwner(request, env)))
    return error("Sign in to Cappy’s workspace to continue.", 401);
  if (
    (url.pathname === "/api/checkout/links" || url.pathname === "/api/checkout/links/revoke") &&
    request.method === "POST"
  )
    return shareLink(request, env);
  if (url.pathname === "/api/checkout" || url.pathname.startsWith("/api/checkout/"))
    return engineAdmin(request, env, url.pathname);
  if (request.method === "GET" && url.pathname === "/api/dashboard") return dashboard(env);
  if (request.method === "GET" && url.pathname === "/api/customers") return listCustomers(url, env);
  if (request.method === "POST" && url.pathname === "/api/customers")
    return createCustomer(request, env);
  const contact = url.pathname.match(/^\/api\/customers\/([^/]+)$/);
  if (contact && request.method === "GET") return customerHistory(env, contact[1]);
  if (contact && request.method === "PATCH") return editCustomer(request, env, contact[1]);
  if (request.method === "GET" && url.pathname === "/api/reception") return receptionList(env);
  if (request.method === "POST" && url.pathname === "/api/reception")
    return saveAppointment(request, env);
  const reception = url.pathname.match(/^\/api\/reception\/([^/]+)$/);
  if (reception && request.method === "PATCH") return saveAppointment(request, env, reception[1]);
  if (url.pathname === "/api/invoices" && request.method === "GET") return listInvoices(env);
  if (url.pathname === "/api/invoices" && request.method === "POST")
    return createInvoice(request, env);
  const invoice = url.pathname.match(/^\/api\/invoices\/([^/]+)\/(payment|checkout)$/);
  if (invoice && request.method === "POST")
    return invoice[2] === "payment"
      ? recordPayment(request, env, invoice[1])
      : startCheckout(env, invoice[1], "invoice");
  const close = url.pathname.match(/^\/api\/(?:invoices|billing)\/([^/]+)\/close-checkout$/);
  if (close && request.method === "POST") return closeCheckout(env, close[1]);
  if (request.method === "GET" && url.pathname === "/api/settings") return getSettingsResponse(env);
  if (request.method === "POST" && url.pathname === "/api/settings")
    return saveSettings(request, env);
  if (request.method === "POST" && url.pathname === "/api/settings/logo")
    return uploadLogo(request, env);
  if (request.method === "GET" && url.pathname === "/api/media/logo")
    return serveAvatar(env, "brand/logo");
  if (request.method === "POST" && url.pathname === "/api/assistant/avatar")
    return uploadAvatar(request, env);
  if (request.method === "GET" && url.pathname === "/api/media/avatar") return serveAvatar(env);
  if (request.method === "POST" && url.pathname === "/api/imports/customers")
    return importCustomers(request, env);
  if (request.method === "GET" && url.pathname === "/api/estimates") return listEstimates(env);
  if (request.method === "POST" && url.pathname === "/api/estimates/draft")
    return createDraft(request, env);
  if (request.method === "POST" && url.pathname === "/api/estimates/transcribe")
    return transcribeEstimate(request, env);
  const delivery = url.pathname.match(/^\/api\/estimates\/([^/]+)\/deliver$/);
  if (request.method === "POST" && delivery) return queueEstimate(env, delivery[1]);
  const approval = url.pathname.match(/^\/api\/estimates\/([^/]+)\/approve$/);
  if (request.method === "POST" && approval) return approveEstimate(approval[1], request, env);
  const estimate = url.pathname.match(/^\/api\/estimates\/([^/]+)$/);
  if (request.method === "PATCH" && estimate) return updateEstimate(estimate[1], request, env);
  if (request.method === "GET" && url.pathname === "/api/billing") return listBilling(env);
  if (request.method === "POST" && url.pathname === "/api/billing")
    return saveBilling(request, env);
  const billingActivation = url.pathname.match(/^\/api\/billing\/([^/]+)\/activate$/);
  if (request.method === "POST" && billingActivation)
    return startCheckout(env, billingActivation[1], "recurring");
  const billing = url.pathname.match(/^\/api\/billing\/([^/]+)$/);
  if (request.method === "PATCH" && billing) return updateBilling(billing[1], request, env);
  if (request.method === "POST" && url.pathname === "/api/billing/connect")
    return json({
      url: env.ALLOWED_ORIGIN + "/#settings/checkout",
      configured: (await processorState(env)).ready,
    });
  if (request.method === "POST" && url.pathname === "/api/assistant/message")
    return assistant(request, env);
  if (request.method === "POST" && url.pathname === "/api/video/session")
    return videoSession(request, env);
  if (request.method === "POST" && url.pathname === "/api/receptionist/config")
    return saveSettings(request, env);
  return error("Not found", 404);
}

async function listCustomers(url: URL, env: Env) {
  const after = url.searchParams.get("after") || "";
  const r = await env.DB.prepare(
    "SELECT " +
      customerCols +
      " FROM customers WHERE (source<>'demo' OR EXISTS(SELECT 1 FROM estimates WHERE customer_id=customers.id) OR EXISTS(SELECT 1 FROM recurring_billing WHERE customer_id=customers.id) OR EXISTS(SELECT 1 FROM invoices WHERE customer_id=customers.id) OR EXISTS(SELECT 1 FROM reception WHERE customer_id=customers.id)) AND id>? ORDER BY id LIMIT 251",
  )
    .bind(after)
    .all<{ id: string }>();
  const customers = r.results.slice(0, 250);
  return json({
    customers: customers.map(customerRecord),
    next: r.results.length > 250 ? customers.at(-1)?.id : null,
  });
}
function validateCustomer(input: CustomerInput) {
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 200)
    return "Enter a customer name of up to 200 characters.";
  if (
    input.email &&
    (typeof input.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()))
  )
    return "Check the email address.";
  if (
    [input.phone, input.address, input.notes].some(
      (v) => v != null && (typeof v !== "string" || v.length > 2400),
    )
  )
    return "Contact details are too long.";
  return null;
}
async function duplicateEmail(env: Env, email: string, id: string) {
  return (
    email &&
    (await env.DB.prepare("SELECT id FROM customers WHERE lower(email)=? AND id<>?")
      .bind(email, id)
      .first())
  );
}
async function editCustomer(request: Request, env: Env, id: string) {
  const input = await readJson<CustomerInput>(request),
    invalid = validateCustomer(input);
  if (invalid) return error(invalid);
  const email = input.email?.trim().toLowerCase() || "";
  if (await duplicateEmail(env, email, id))
    return error("A customer already uses this email.", 409);
  const result = await env.DB.prepare(
    "UPDATE customers SET name=?,email=?,phone=?,phone_key=?,address=?,notes=?,profile_json=coalesce(?,profile_json),updated_at=CURRENT_TIMESTAMP WHERE id=?",
  )
    .bind(
      input.name!.trim(),
      email || null,
      input.phone?.trim() || null,
      phoneKey(input.phone || ""),
      input.address?.trim() || "",
      input.notes?.trim() || "",
      input.profile === undefined ? null : JSON.stringify(profile(input.profile)),
      id,
    )
    .run();
  return result.meta.changes ? json({ id }) : error("Customer not found.", 404);
}
async function createCustomer(request: Request, env: Env): Promise<Response> {
  const input = await readJson<CustomerInput>(request),
    invalid = validateCustomer(input);
  if (invalid) return error(invalid);
  const id = crypto.randomUUID(),
    email = input.email?.trim().toLowerCase() || "";
  if (await duplicateEmail(env, email, id))
    return error("A customer already uses this email.", 409);
  const amountCents = input.amount_cents || 0;
  if (amountCents !== 0 && !validAmount(amountCents)) return error("Enter a valid monthly amount.");
  const statements = [
    env.DB.prepare(
      "INSERT INTO customers(id,name,email,phone,phone_key,address,notes,amount_cents,billing_status,profile_json) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      id,
      input.name!.trim(),
      email || null,
      input.phone?.trim() || null,
      phoneKey(input.phone || ""),
      input.address?.trim() || "",
      input.notes?.trim() || "",
      amountCents,
      amountCents ? "pending" : "not_configured",
      JSON.stringify(profile(input.profile)),
    ),
  ];
  if (amountCents > 0)
    statements.push(
      env.DB.prepare(
        "INSERT INTO recurring_billing (id, customer_id, amount_cents, interval, status) VALUES (?, ?, ?, 'monthly', 'pending')",
      ).bind(crypto.randomUUID(), id, amountCents),
    );
  await env.DB.batch(statements);
  await audit(env, "cappy", "customer.created", "customer", id, {});
  return json({ customer: { ...input, id } }, 201);
}

async function listEstimates(env: Env): Promise<Response> {
  const result = await env.DB.prepare(
    `
    SELECT e.id, e.customer_id, e.summary, e.total_cents, e.status, e.approved_at, e.emailed_at, e.created_at,
      c.name customer_name, c.email customer_email, m.state email_state
    FROM estimates e LEFT JOIN customers c ON c.id = e.customer_id LEFT JOIN estimate_email m ON m.estimate_id=e.id
    ORDER BY CASE e.status WHEN 'draft' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, e.created_at DESC

  `,
  ).all();
  return json({ estimates: result.results });
}

async function updateEstimate(id: string, request: Request, env: Env): Promise<Response> {
  const input = await readJson<{
    summary?: string;
    total_cents?: number;
    customer_id?: string | null;
  }>(request);
  if (!input.summary?.trim()) return error("Estimate summary is required");
  if (input.summary.length > 8_000) return error("Estimate summary is too long");
  if (!Number.isInteger(input.total_cents) || (input.total_cents || 0) < 0)
    return error("Estimate total must be a positive dollar amount");
  const result = await env.DB.prepare(
    "UPDATE estimates SET customer_id = ?, summary = ?, total_cents = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'draft'",
  )
    .bind(input.customer_id || null, input.summary.trim(), input.total_cents, id)
    .run();
  if (!result.meta.changes) return error("Draft estimate not found", 404);
  await audit(env, "cappy", "estimate.updated", "estimate", id, {});
  return json({ estimate_id: id, status: "draft" });
}

async function createDraft(request: Request, env: Env): Promise<Response> {
  const input = await readJson<{ transcript?: string; customer_id?: string }>(request);
  if (
    typeof input.transcript !== "string" ||
    !input.transcript.trim() ||
    input.transcript.length > 8000
  )
    return error("Enter job details in 8,000 characters or fewer.");
  const drafted = await draftEstimate(env, input.transcript);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO estimates (id, customer_id, transcript, summary, total_cents) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(
      id,
      input.customer_id || null,
      input.transcript.trim(),
      drafted.summary,
      drafted.total_cents,
    )
    .run();
  await audit(env, "cappy", "estimate.drafted", "estimate", id, {});
  return json({ estimate: { id, ...drafted, status: "draft" } }, 201);
}

async function transcribeEstimate(request: Request, env: Env): Promise<Response> {
  const form = await request.formData();
  const audio = form.get("audio");
  const customerId = String(form.get("customer_id") || "").trim() || null;
  if (!(audio instanceof File)) return error("Audio file is required");
  if (audio.size > 12_000_000) return error("Recording is too large", 413);
  const key = await secret(env, "DEEPGRAM_API_KEY");
  const response = await fetch(
    "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true",
    {
      method: "POST",
      headers: { authorization: `Token ${key}`, "content-type": audio.type || "audio/webm" },
      body: audio.stream(),
    },
  );
  if (!response.ok) return error(`Transcription service returned ${response.status}`, 502);
  const payload = (await response.json()) as {
    results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
  };
  const transcript = payload.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim();
  if (!transcript) return error("I could not hear enough to create an estimate");
  const drafted = await draftEstimate(env, transcript);
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO estimates (id, customer_id, transcript, summary, total_cents) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(id, customerId, transcript, drafted.summary, drafted.total_cents)
    .run();
  await audit(env, "cappy", "estimate.voice_drafted", "estimate", id, {});
  return json({ transcript, estimate: { id, ...drafted, status: "draft" } }, 201);
}

async function queueEstimate(env: Env, id: string) {
  const mail = await env.DB.prepare("SELECT state FROM estimate_email WHERE estimate_id=?")
    .bind(id)
    .first<{ state: string }>();
  if (!mail) return error("Email was not requested for this estimate.", 409);
  if (mail.state === "pending") {
    try {
      await env.JOBS.send({ type: "estimate.approved", estimate_id: id });
    } catch {
      return json({
        estimate_id: id,
        status: "approved",
        queued_email: false,
        delivery_pending: true,
      });
    }
    await env.DB.prepare(
      "UPDATE estimate_email SET state='queued' WHERE estimate_id=? AND state='pending'",
    )
      .bind(id)
      .run();
  }
  return json({ estimate_id: id, status: "approved", queued_email: true });
}

async function approveEstimate(id: string, request: Request, env: Env) {
  const input = await readJson<{ send_email?: boolean }>(request);
  if (typeof input.send_email !== "boolean")
    return error("Confirm whether to email the approved estimate.");
  const db = env.DB;
  const statements = [];
  if (input.send_email)
    statements.push(
      db
        .prepare(
          `INSERT INTO estimate_email(estimate_id,recipient,recipient_name)
    SELECT e.id,c.email,c.name FROM estimates e JOIN customers c ON c.id=e.customer_id
    WHERE e.id=? AND e.status='draft' AND coalesce(c.email,'')<>'' ON CONFLICT DO NOTHING`,
        )
        .bind(id),
    );
  statements.push(
    db
      .prepare(
        `UPDATE estimates SET status = 'approved',approved_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'draft' AND (?=0 OR EXISTS(SELECT 1 FROM estimate_email WHERE estimate_id=?))`,
      )
      .bind(id, input.send_email ? 1 : 0, id),
  );
  const changes = await db.batch(statements);
  if (!changes.at(-1)?.meta.changes) {
    const current = await db
      .prepare("SELECT status FROM estimates WHERE id=?")
      .bind(id)
      .first<{ status: string }>();
    if (current?.status === "approved" && input.send_email) return queueEstimate(env, id);
    return current?.status === "draft"
      ? error("Add a customer email before sending this estimate")
      : error("Draft estimate not found", 404);
  }
  await audit(env, "cappy", "estimate.approved", "estimate", id, {
    email_requested: input.send_email,
  });
  return input.send_email
    ? queueEstimate(env, id)
    : json({ estimate_id: id, status: "approved", queued_email: false });
}

async function listBilling(env: Env): Promise<Response> {
  const result = await env.DB.prepare(
    `
    SELECT r.id, r.customer_id, r.amount_cents, r.interval, r.next_bill_at, r.status, r.stripe_subscription_id, r.plan_name,r.offer_id,
      c.name customer_name, c.email customer_email, c.address customer_address
    FROM recurring_billing r JOIN customers c ON c.id = r.customer_id
    ORDER BY CASE r.status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 WHEN 'setup_pending' THEN 2 ELSE 3 END, c.name
  `,
  ).all();
  return json({ billing: result.results });
}

function validateBilling(input: BillingInput, authorizedZero = false): string | null {
  if (!input.customer_id?.trim()) return "Customer is required";
  if (!validAmount(input.amount_cents) && !(authorizedZero && input.amount_cents === 0))
    return "Billing amount must be greater than zero";
  if (input.next_bill_at && !isoDate(input.next_bill_at)) return "Choose a valid first bill date";
  if (!intervals.includes(input.interval || "")) return "Choose a valid billing interval";
  return null;
}

async function saveBilling(request: Request, env: Env): Promise<Response> {
  const input = await readJson<BillingInput>(request);
  const validation = validateBilling(input);
  if (validation) return error(validation);
  const offer = input.offer_id
    ? await env.DB.prepare(
        "SELECT id,name,amount_cents,interval FROM payme_offers WHERE id=? AND active=1",
      )
        .bind(input.offer_id)
        .first<{ id: string; name: string; amount_cents: number; interval: string }>()
    : null;
  if (
    input.offer_id &&
    (!offer || offer.amount_cents !== input.amount_cents || offer.interval !== input.interval)
  )
    return error("The plan changed. Re-select it before saving.", 409);
  if (
    input.plan_name != null &&
    (typeof input.plan_name !== "string" || input.plan_name.length > 180)
  )
    return error("Use a shorter plan name.");
  const customer = await env.DB.prepare("SELECT id FROM customers WHERE id = ?")
    .bind(input.customer_id)
    .first();
  if (!customer) return error("Customer not found", 404);
  const id = crypto.randomUUID();
  const result = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recurring_billing(id,customer_id,amount_cents,interval,next_bill_at,plan_name,offer_id,status)
      SELECT ?,?,?,?,?,?,?,'pending' WHERE NOT EXISTS (SELECT 1 FROM recurring_billing WHERE customer_id=? AND status<>'canceled')`,
    ).bind(
      id,
      input.customer_id,
      input.amount_cents,
      input.interval,
      input.next_bill_at || null,
      offer?.name || input.plan_name?.trim() || "",
      offer?.id || null,
      input.customer_id,
    ),
    env.DB.prepare(
      "UPDATE customers SET amount_cents=?,billing_status='pending' WHERE id=? AND EXISTS (SELECT 1 FROM recurring_billing WHERE id=?)",
    ).bind(input.amount_cents, input.customer_id, id),
  ]);
  if (!result[0].meta.changes)
    return error("This customer already has a schedule. Open it in Billing.", 409);
  return json({ billing_id: id, status: "pending" }, 201);
}

async function updateBilling(id: string, request: Request, env: Env) {
  const current = await env.DB.prepare("SELECT * FROM recurring_billing WHERE id=?")
    .bind(id)
    .first<{
      customer_id: string;
      plan_name: string;
      offer_id: string | null;
      amount_cents: number;
      interval: string;
      next_bill_at: string | null;
      status: string;
      stripe_subscription_id: string | null;
    }>();
  if (!current) return error("Billing schedule not found.", 404);
  const body = await readJson<BillingInput>(request),
    input = { ...current, ...body };
  if (input.customer_id !== current.customer_id) return error("Choose the original customer.");
  const invalid = validateBilling(
    input,
    Boolean(current.stripe_subscription_id && current.amount_cents === 0),
  );
  if (invalid) return error(invalid);
  if (
    input.plan_name != null &&
    (typeof input.plan_name !== "string" || input.plan_name.length > 180)
  )
    return error("Check the service plan name.");
  if (current.stripe_subscription_id) {
    if (
      input.amount_cents !== current.amount_cents ||
      input.interval !== current.interval ||
      (input.next_bill_at || null) !== current.next_bill_at
    )
      return error(
        "Pause or resume this authorized schedule here. A new price needs the customer’s authorization.",
        409,
      );
    if (!(
      (current.status === "active" && body.status === "paused") ||
      (current.status === "paused" && body.status === "active")
    ))
      return error("Choose Pause or Resume for an authorized subscription.", 409);
    const fail = await changeCollection(env, id, current.stripe_subscription_id, body.status!);
    if (fail) return fail;
  } else if (current.status !== "pending" || (body.status && body.status !== "pending"))
    return error("Close any open checkout link before editing this schedule.", 409);
  const status = body.status || current.status;
  const saved = await env.DB.batch([
    env.DB.prepare(
      `UPDATE recurring_billing SET amount_cents=?,interval=?,next_bill_at=?,status=?,plan_name=?,offer_id=CASE WHEN amount_cents=? AND interval=? AND plan_name=? THEN offer_id ELSE NULL END,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status=?
      AND NOT EXISTS(SELECT 1 FROM checkout_sessions WHERE entity_id=? AND state IN ('creating','open'))`,
    ).bind(
      input.amount_cents,
      input.interval,
      input.next_bill_at || null,
      status,
      input.plan_name ?? "",
      input.amount_cents,
      input.interval,
      input.plan_name ?? "",
      id,
      current.status,
      id,
    ),
    env.DB.prepare(
      "UPDATE customers SET amount_cents=(SELECT amount_cents FROM recurring_billing WHERE id=?),billing_status=(SELECT status FROM recurring_billing WHERE id=?) WHERE id=?",
    ).bind(id, id, current.customer_id),
  ]);
  if (!saved[0].meta.changes)
    return error(
      "The schedule changed or has an open checkout link. Refresh it before editing.",
      409,
    );
  return json({ billing_id: id, status });
}

async function assistant(request: Request, env: Env): Promise<Response> {
  const input = await readJson<AssistantInput>(request);
  if (typeof input.message !== "string" || !input.message.trim() || input.message.length > 4000)
    return error("Enter a question under 4,000 characters.");
  const customers = await env.DB.prepare(
    "SELECT id, name, address, amount_cents, billing_status FROM customers ORDER BY updated_at DESC LIMIT 25",
  ).all();
  const estimates = await env.DB.prepare(
    "SELECT id, summary, total_cents, status, created_at FROM estimates ORDER BY created_at DESC LIMIT 15",
  ).all();
  const billing = await env.DB.prepare(
    "SELECT r.id, r.amount_cents, r.interval, r.next_bill_at, r.status, c.name customer_name FROM recurring_billing r JOIN customers c ON c.id = r.customer_id ORDER BY r.updated_at DESC LIMIT 25",
  ).all();
  const [invoices, visits] = await env.DB.batch([
    env.DB.prepare(
      "SELECT i.reference,i.description,i.amount_cents,i.status,i.due_date,c.name customer FROM invoices i JOIN customers c ON c.id=i.customer_id ORDER BY i.created_at DESC LIMIT 25",
    ),
    env.DB.prepare(
      "SELECT r.kind,r.message,r.status,r.starts_at,c.name customer FROM reception r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status IN ('new','booked') ORDER BY r.created_at DESC LIMIT 25",
    ),
  ]);
  const settings = await loadSettings(env);
  const reply = await askRuntime(
    env,
    [
      {
        role: "system",
        content: `You are Cappy's Electrical office assistant. Personality: ${settings.assistant.personality} Use the supplied business data. Never claim an action was completed unless the tool data proves it. Estimates require Cappy's visible approval before email.`,
      },
      {
        role: "system",
        content: JSON.stringify({
          customers: customers.results,
          estimates: estimates.results,
          recurring_billing: billing.results,
          invoices: invoices.results,
          reception: visits.results,
        }),
      },
      { role: "user", content: input.message.trim() },
    ],
    350,
  );
  return json({
    reply:
      reply ||
      "The chat service is awaiting connection. You can still create an estimate, look up a customer, or book a visit here.",
  });
}

async function videoSession(request: Request, env: Env): Promise<Response> {
  await readJson<Record<string, unknown>>(request);
  const settings = await loadSettings(env);
  const origin = env.ALLOWED_ORIGIN;
  const response = await env.VIDEO.fetch("https://video.internal/api/video/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tenant_id: env.TENANT_ID,
      agent_name: "cappys-assistant",
      personality: settings.assistant.personality,
      voice: settings.assistant.voice,
      avatar_url: settings.assistant.has_avatar ? `${origin}/api/media/avatar` : null,
    }),
  });
  if (!response.ok) return error("Video assistant could not start", 502);
  return new Response(response.body, response);
}

async function loadSettings(env: Env): Promise<AppSettings> {
  const result = await env.DB.prepare(
    "SELECT key, value_json FROM settings WHERE key IN ('assistant','receptionist')",
  ).all<{ key: string; value_json: string }>();
  const settings = structuredClone(DEFAULT_SETTINGS);
  for (const row of result.results) {
    try {
      const stored = JSON.parse(row.value_json) as Record<string, unknown>;
      if (row.key === "assistant")
        settings.assistant = { ...settings.assistant, ...stored } as AppSettings["assistant"];
      if (row.key === "receptionist")
        settings.receptionist = {
          ...settings.receptionist,
          ...stored,
        } as AppSettings["receptionist"];
    } catch {
      console.warn(JSON.stringify({ event: "invalid_setting", key: row.key }));
    }
  }
  return settings;
}

async function getSettingsResponse(env: Env): Promise<Response> {
  const receipt = await env.DB.prepare(
    "SELECT max(CASE WHEN channel='call' THEN created_at END) last_call,max(CASE WHEN channel='sms' THEN created_at END) last_sms FROM reception",
  ).first();
  const brand = await env.DB.prepare(
    "SELECT value_json FROM settings WHERE key='brand_logo'",
  ).first<{ value_json: string }>();
  return json({
    settings: await loadSettings(env),
    brand_version: brand?.value_json || "",
    connections: {
      payments: (await processorState(env)).ready,
      assistant: Boolean(env.EILA_RUNTIME_URL),
      ...receipt,
    },
  });
}
async function saveSettings(request: Request, env: Env) {
  const input = await readJson<Partial<AppSettings>>(request),
    current = await loadSettings(env);
  const a = { ...current.assistant, ...input.assistant },
    r = { ...current.receptionist, ...input.receptionist };
  if (
    typeof a.personality !== "string" ||
    !a.personality.trim() ||
    a.personality.length > 600 ||
    !["vale", "marin", "cedar"].includes(a.voice)
  )
    return error("Choose a listed voice and a personality of up to 600 characters.");
  if ([r.enabled, r.sms, r.appointments, r.ai_triage].some((v) => typeof v !== "boolean"))
    return error("Invalid receptionist setting.");
  if (
    typeof r.phone !== "string" ||
    ((r.phone || r.enabled || r.sms) && !/^\+[1-9]\d{6,14}$/.test(r.phone))
  )
    return error("Enter the business number with its country code, such as +15550100123.");
  if ([r.greeting, r.sms_reply].some((v) => typeof v !== "string" || !v.trim() || v.length > 480))
    return error("Enter a greeting and text reply of up to 480 characters each.");
  const settings: AppSettings = {
    assistant: {
      personality: a.personality.trim(),
      voice: a.voice,
      has_avatar: current.assistant.has_avatar,
    },
    receptionist: {
      enabled: r.enabled,
      sms: r.sms,
      appointments: r.appointments,
      ai_triage: r.ai_triage,
      phone: r.phone,
      greeting: r.greeting.trim(),
      sms_reply: r.sms_reply.trim(),
    },
  };
  await env.DB.batch(
    Object.entries(settings).map(([k, v]) =>
      env.DB.prepare(
        "INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=CURRENT_TIMESTAMP",
      ).bind(k, JSON.stringify(v)),
    ),
  );
  return json({ settings });
}

async function uploadAvatar(request: Request, env: Env): Promise<Response> {
  const form = await request.formData();
  const avatar = form.get("avatar");
  if (!(avatar instanceof File)) return error("Avatar image is required");
  if (!new Set(["image/jpeg", "image/png", "image/webp"]).has(avatar.type))
    return error("Avatar must be a JPEG, PNG or WebP image");
  if (avatar.size > 5_000_000) return error("Avatar must be smaller than 5 MB", 413);
  await env.MEDIA.put("assistant/avatar", avatar.stream(), {
    httpMetadata: { contentType: avatar.type, cacheControl: "public, max-age=300" },
  });
  const settings = await loadSettings(env);
  settings.assistant.has_avatar = true;
  await env.DB.prepare(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('assistant', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = CURRENT_TIMESTAMP",
  )
    .bind(JSON.stringify(settings.assistant))
    .run();
  await audit(env, "cappy", "assistant.avatar_updated", "settings", "assistant", {
    content_type: avatar.type,
    size: avatar.size,
  });
  return json({ avatar_url: "/api/media/avatar", has_avatar: true });
}

async function uploadLogo(request: Request, env: Env) {
  const file = (await request.formData()).get("logo");
  if (
    !(file instanceof File) ||
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 5000000 ||
    !file.size
  )
    return error("Choose a PNG, JPEG or WebP logo under 5 MB.");
  const version = crypto.randomUUID();
  await env.MEDIA.put("brand/logo", file.stream(), { httpMetadata: { contentType: file.type } });
  await env.DB.prepare(
    "INSERT INTO settings(key,value_json) VALUES ('brand_logo',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
  )
    .bind(version)
    .run();
  return json({ version });
}
async function serveAvatar(env: Env, path = "assistant/avatar"): Promise<Response> {
  const avatar = await env.MEDIA.get(path);
  if (!avatar) return error("Avatar not found", 404);
  const headers = new Headers();
  avatar.writeHttpMetadata(headers);
  headers.set("etag", avatar.httpEtag);
  headers.set("cache-control", "private, no-store");
  return new Response(avatar.body, { headers });
}

async function audit(
  env: Env,
  actor: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO audit_events (id, actor, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), actor, action, entityType, entityId, JSON.stringify(details))
    .run();
  env.ANALYTICS.writeDataPoint({
    blobs: [env.TENANT_ID, action, entityType],
    doubles: [1],
    indexes: [entityId],
  });
}
