import { createHash, randomBytes } from "node:crypto";
import { invoiceLines, type GuestOrder } from "../../shared/business";
import { invoiceRecord, shopConfig } from "./business";
import { findCoupon } from "./checkoutAdmin";
import { closeCheckout, startCheckout } from "./payments";
import { processorState } from "./merchant";
import { error, json, readJson } from "./http";
type Link = { entity_id: string; kind: "invoice" | "recurring"; token: string };
export async function shareLink(req: Request, env: Env) {
  const b = await readJson<{ id: string; kind: "invoice" | "recurring" }>(req);
  if (!b.id || !["invoice", "recurring"].includes(b.kind))
    return error("Choose an invoice or recurring schedule.");
  if (new URL(req.url).pathname.endsWith("/revoke")) {
    await env.DB.prepare("DELETE FROM payme_links WHERE entity_id=? AND kind=?")
      .bind(b.id, b.kind)
      .run();
    return closeCheckout(env, b.id);
  }
  const table = b.kind === "invoice" ? "invoices" : "recurring_billing";
  const allowed = b.kind === "invoice" ? "status='open'" : "status IN ('pending','setup_pending')";
  const token = randomBytes(32).toString("hex");
  const link = await env.DB.prepare(
    `INSERT INTO payme_links(entity_id,kind,token) SELECT id,?,? FROM ${table} WHERE id=? AND ${allowed}
   ON CONFLICT(entity_id) DO UPDATE SET kind=excluded.kind WHERE kind=excluded.kind RETURNING token`,
  )
    .bind(b.kind, token, b.id)
    .first<{ token: string }>();
  return link
    ? json({ url: env.ALLOWED_ORIGIN + "/#pay/" + link.token })
    : error("This bill is no longer open for checkout.", 409);
}
async function order(env: Env, link: Link, requested: string): Promise<GuestOrder | null> {
  const [{ config }, processor, locked] = await Promise.all([
    shopConfig(env),
    processorState(env),
    env.DB.prepare(
      "SELECT promo_code,discount_cents FROM checkout_sessions WHERE entity_id=? AND state IN ('open','creating')",
    )
      .bind(link.entity_id)
      .first<{ promo_code: string; discount_cents: number }>(),
  ]);
  let base: Pick<
    GuestOrder,
    | "description"
    | "reference"
    | "interval"
    | "due"
    | "subtotal"
    | "tax"
    | "credit"
    | "discount"
    | "code"
    | "lines"
    | "status"
  >;
  if (link.kind === "invoice") {
    const row = await env.DB.prepare("SELECT * FROM invoices WHERE id=?")
      .bind(link.entity_id)
      .first();
    if (!row) return null;
    const i = invoiceRecord(row),
      tax = i.details?.tax_cents || 0;
    base = {
      description: i.description,
      reference: i.reference,
      interval: "",
      due: i.due_date || "",
      subtotal: (i.gross_cents ?? i.amount_cents) - tax,
      tax,
      credit: i.opening_credit_cents,
      discount: i.discount_cents || 0,
      code: i.coupon_code || "",
      lines: invoiceLines(i),
      status: i.status,
    };
  } else {
    const r = await env.DB.prepare(
      "SELECT plan_name,amount_cents,interval,next_bill_at,status FROM recurring_billing WHERE id=?",
    )
      .bind(link.entity_id)
      .first<{
        plan_name: string;
        amount_cents: number;
        interval: string;
        next_bill_at: string;
        status: string;
      }>();
    if (!r) return null;
    const title = r.plan_name || "Recurring electrical service";
    base = {
      description: title,
      reference: "Recurring billing",
      interval: r.interval,
      due: r.next_bill_at || "",
      subtotal: r.amount_cents,
      tax: 0,
      credit: 0,
      discount: 0,
      code: "",
      lines: [{ description: title, qty: 1, unit_cents: r.amount_cents }],
      status: r.status,
    };
  }
  const canCoupon =
    config.coupons &&
    !base.code &&
    !locked &&
    (link.kind === "invoice"
      ? base.status === "open"
      : ["pending", "setup_pending"].includes(base.status));
  const want = requested.trim().toUpperCase();
  if (locked?.promo_code) {
    base.code = locked.promo_code;
    base.discount += locked.discount_cents;
  }
  if (want && want !== base.code) {
    if (!canCoupon) throw new Error("This payment request already has fixed terms.");
    const p = await findCoupon(env, want, Math.max(0, base.subtotal - base.credit));
    base.discount = p.discount;
    base.code = p.coupon.code;
  }
  return {
    ...base,
    kind: link.kind,
    total: Math.max(0, base.subtotal + base.tax - base.discount - base.credit),
    selection_code: locked?.promo_code || (canCoupon ? want : ""),
    can_coupon: canCoupon,
    can_pay: config.cards && processor.ready,
    settings: config,
  };
}
export async function guestRoute(req: Request, env: Env, path: string) {
  const match = path.match(/^\/api\/public\/checkout\/([a-f0-9]{64})(?:\/(quote|start))?$/);
  if (!match || req.method !== (match[2] ? "POST" : "GET"))
    return error("Payment request not found.", 404);
  const link = await env.DB.prepare("SELECT entity_id,kind,token FROM payme_links WHERE token=?")
    .bind(match[1])
    .first<Link>();
  if (!link) return error("This payment link has closed. Contact the shop for a new one.", 404);
  let code = "";
  if (match[2]) {
    if (!req.headers.get("content-type")?.includes("application/json"))
      return error("Open the shop payment request.", 415);
    const key =
        "payme:" +
        createHash("sha256")
          .update(match[1] + ":" + (req.headers.get("CF-Connecting-IP") || "local"))
          .digest("hex"),
      now = Math.floor(Date.now() / 1000);
    const [, limit] = await env.DB.batch([
      env.DB.prepare("DELETE FROM sign_in_limits WHERE until<=?").bind(now),
      env.DB.prepare(
        `INSERT INTO sign_in_limits(key,attempts,until) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 WHERE attempts<50`,
      ).bind(key, now + 600),
    ]);
    if (!limit.meta.changes) return error("Please try this request again in a few minutes.", 429);
    const b = await readJson<{ code?: string }>(req, 256);
    if (b.code != null && (typeof b.code !== "string" || b.code.length > 40))
      return error("Check the coupon code.");
    code = b.code?.trim() || "";
  }
  if (match[2] === "start") return startCheckout(env, link.entity_id, link.kind, code, link.token);
  try {
    const result = await order(env, link, code);
    return result ? json(result) : error("Payment request not found.", 404);
  } catch (e) {
    if (e instanceof Error && /coupon|fixed terms/i.test(e.message)) return error(e.message);
    throw e;
  }
}
