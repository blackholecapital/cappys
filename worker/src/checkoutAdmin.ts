import {
  cadenceLabels,
  checkoutDefaults,
  couponAmount,
  normalizeCode,
  type Coupon,
  type Offer,
  type CheckoutConfig,
} from "../../shared/business";
import { isoDate, validAmount } from "../../shared/model";
import { shopConfig } from "./business";
import { error, InputError, json, readJson } from "./http";
import { processorState, saveProcessor } from "./merchant";
export const couponSelect =
  "SELECT c.*,(SELECT count(*) FROM payme_redemptions r WHERE r.coupon_id=c.id) uses FROM payme_coupons c";
export async function findCoupon(env: Env, code: string, subtotal: number) {
  const coupon = await env.DB.prepare(couponSelect + " WHERE c.code=?")
    .bind(normalizeCode(code))
    .first<Coupon>();
  if (!coupon) throw new InputError("Coupon not found.");
  try {
    return { coupon, discount: couponAmount(coupon, subtotal) };
  } catch (e) {
    throw new InputError((e as Error).message);
  }
}
function limited(input: unknown, len: number, label: string) {
  if (typeof input !== "string" || input.length > len) throw new InputError("Check " + label + ".");
  return input.trim();
}
export async function engineAdmin(req: Request, env: Env, path: string) {
  if (path === "/api/checkout" && req.method === "GET") {
    const [setup, cp, offers, processor] = await Promise.all([
      shopConfig(env),
      env.DB.prepare(couponSelect + " ORDER BY c.active DESC,c.code").all(),
      env.DB.prepare("SELECT * FROM payme_offers ORDER BY active DESC,name").all(),
      processorState(env),
    ]);
    return json({ ...setup, coupons: cp.results, offers: offers.results, processor });
  }
  if (req.method !== "POST") return error("Not found", 404);
  if (path === "/api/checkout/processor") return saveProcessor(env, req);
  if (path === "/api/checkout/preferences") {
    const b = await readJson<{ config: CheckoutConfig; version: number }>(req);
    if (!b.config || !Number.isInteger(b.version)) return error("Refresh checkout settings.");
    const config = { ...checkoutDefaults };
    for (const k of Object.keys(config) as (keyof CheckoutConfig)[]) {
      if (k === "cards" || k === "coupons") {
        if (typeof b.config[k] !== "boolean") return error("Check the payment switches.");
        config[k] = b.config[k];
      } else if (k === "due_days") {
        if (!Number.isInteger(b.config[k]) || b.config[k] < 0 || b.config[k] > 365)
          return error("Choose terms from 0 to 365 days.");
        config[k] = b.config[k];
      } else config[k] = limited(b.config[k], k === "manual" || k === "terms" ? 1000 : 250, k);
    }
    if (!config.shop_name || (config.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.email)))
      return error("Check the shop name and public email.");
    const result = await env.DB.prepare(
      `INSERT INTO settings(key,value_json) SELECT 'payme_checkout',? WHERE ?=0 OR EXISTS(SELECT 1 FROM settings WHERE key='payme_checkout')
     ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=CURRENT_TIMESTAMP WHERE json_extract(settings.value_json,'$.version')=?`,
    )
      .bind(JSON.stringify({ config, version: b.version + 1 }), b.version, b.version)
      .run();
    return result.meta.changes
      ? json({ saved: true })
      : error("Checkout settings changed. Reopen Settings before saving.", 409);
  }
  if (path === "/api/checkout/coupons") {
    const b = await readJson<Coupon>(req),
      code = normalizeCode(limited(b.code, 40, "coupon code"));
    if (
      !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code) ||
      !["percent", "fixed"].includes(b.type) ||
      !validAmount(b.value) ||
      (b.type === "percent" && b.value > 10000) ||
      !Number.isSafeInteger(b.max_uses) ||
      b.max_uses < 0 ||
      b.max_uses > 1000000 ||
      typeof b.expiry !== "string" ||
      (b.expiry && !isoDate(b.expiry)) ||
      ![0, 1].includes(b.active)
    )
      return error("Check the coupon code, value, expiry and usage limit.");
    const id = b.id || crypto.randomUUID();
    try {
      const q = b.id
        ? env.DB.prepare(
            "UPDATE payme_coupons SET code=?,type=?,value=?,expiry=?,max_uses=?,active=?,revision=revision+1 WHERE id=? AND revision=? AND (?=0 OR ?>=(SELECT count(*) FROM payme_redemptions WHERE coupon_id=?))",
          ).bind(
            code,
            b.type,
            b.value,
            b.expiry,
            b.max_uses,
            b.active,
            id,
            b.revision,
            b.max_uses,
            b.max_uses,
            id,
          )
        : env.DB.prepare(
            "INSERT INTO payme_coupons(code,type,value,expiry,max_uses,active,id) VALUES (?,?,?,?,?,?,?)",
          ).bind(code, b.type, b.value, b.expiry, b.max_uses, b.active, id);
      return (await q.run()).meta.changes
        ? json({ id })
        : error("The coupon changed or already has more uses. Refresh and review it.", 409);
    } catch (e) {
      if (/unique constraint/i.test(String(e)))
        return error("A coupon already uses that code.", 409);
      throw e;
    }
  }
  if (path === "/api/checkout/offers") {
    const b = await readJson<Offer>(req),
      name = limited(b.name, 120, "plan name"),
      desc = limited(b.description, 600, "description");
    if (
      !name ||
      !validAmount(b.amount_cents) ||
      !Object.hasOwn(cadenceLabels, b.interval) ||
      ![0, 1].includes(b.active)
    )
      return error("Choose a plan name, price and frequency.");
    const id = b.id || crypto.randomUUID();
    const q = b.id
      ? env.DB.prepare(
          "UPDATE payme_offers SET name=?,description=?,amount_cents=?,interval=?,active=?,revision=revision+1 WHERE id=? AND revision=?",
        ).bind(name, desc, b.amount_cents, b.interval, b.active, id, b.revision)
      : env.DB.prepare(
          "INSERT INTO payme_offers(name,description,amount_cents,interval,active,id) VALUES (?,?,?,?,?,?)",
        ).bind(name, desc, b.amount_cents, b.interval, b.active, id);
    return (await q.run()).meta.changes
      ? json({ id })
      : error("This plan changed. Refresh and review it.", 409);
  }
  return error("Not found", 404);
}
