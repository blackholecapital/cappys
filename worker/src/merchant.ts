import Stripe from "stripe";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { error, json, readJson } from "./http";
type PrivatePair = { key: string; webhook: string };
const setting = (env: Env, k: string) => String(Reflect.get(env, k) || "");
const rootKey = (env: Env) => Buffer.from(setting(env, "CAPPYS_CHECKOUT_WRAP_KEY"), "base64");
const envPair = (env: Env): PrivatePair => ({
  key: setting(env, "CAPPYS_STRIPE_SECRET_KEY"),
  webhook: setting(env, "CAPPYS_STRIPE_WEBHOOK_SECRET"),
});
const complete = (p: PrivatePair) => Boolean(p.key && p.webhook);
export function clientFor(key: string) {
  return new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 1,
    timeout: 6500,
  });
}
export async function processorState(env: Env) {
  const r = await env.DB.prepare("SELECT mode,merchant FROM payme_processor WHERE id=1").first<{
    mode: string;
    merchant: string;
  }>();
  const pair = envPair(env);
  return {
    ready: r ? rootKey(env).length === 32 : complete(pair),
    can_setup: rootKey(env).length === 32,
    mode: r?.mode || (complete(pair) ? (pair.key.includes("_live_") ? "live" : "test") : ""),
    merchant: r?.merchant || "",
  };
}
export async function merchantPair(env: Env): Promise<PrivatePair | null> {
  const r = await env.DB.prepare("SELECT sealed FROM payme_processor WHERE id=1").first<{
    sealed: string;
  }>();
  if (!r) {
    const p = envPair(env);
    return complete(p) ? p : null;
  }
  const [iv, tag, data] = r.sealed.split(".").map((v) => Buffer.from(v, "base64"));
  const dec = createDecipheriv("aes-256-gcm", rootKey(env), iv);
  dec.setAAD(Buffer.from(env.TENANT_ID));
  dec.setAuthTag(tag);
  return JSON.parse(Buffer.concat([dec.update(data), dec.final()]).toString());
}
export async function saveProcessor(env: Env, request: Request) {
  if (rootKey(env).length !== 32)
    return error("The shop’s encrypted connection storage needs setup.", 503);
  const { key, webhook } = await readJson<PrivatePair>(request, 2048);
  if (
    typeof key !== "string" ||
    !/^([sr]k)_(test|live)_[A-Za-z0-9_]{12,}$/.test(key) ||
    typeof webhook !== "string" ||
    !/^whsec_[A-Za-z0-9_]{12,}$/.test(webhook)
  )
    return error("Enter the merchant key and the signing secret for this shop’s webhook.");
  const client = clientFor(key);
  let account: Stripe.Account;
  try {
    account = await client.accounts.retrieveCurrent();
  } catch {
    return error(
      "The processor could not verify the merchant key. Check its value and permissions.",
      422,
    );
  }
  const mode = key.includes("_live_") ? "live" : "test";
  const stored = await env.DB.prepare(
    "SELECT sealed,mode,merchant FROM payme_processor WHERE id=1",
  ).first<{ sealed: string; mode: string; merchant: string }>();
  let changesMerchant = Boolean(stored && (stored.merchant !== account.id || stored.mode !== mode));
  const legacy = envPair(env);
  if (!stored && complete(legacy)) {
    let prior;
    try {
      prior = await clientFor(legacy.key).accounts.retrieveCurrent();
    } catch {
      return error(
        "The existing merchant connection needs reconciliation before replacement.",
        409,
      );
    }
    changesMerchant =
      prior.id !== account.id || legacy.key.includes("_live_") !== (mode === "live");
  }
  const iv = randomBytes(12),
    enc = createCipheriv("aes-256-gcm", rootKey(env), iv);
  enc.setAAD(Buffer.from(env.TENANT_ID));
  const bytes = Buffer.concat([enc.update(JSON.stringify({ key, webhook }), "utf8"), enc.final()]);
  const sealed = [iv, enc.getAuthTag(), bytes].map((b) => b.toString("base64")).join(".");
  const result = await env.DB.prepare(
    `INSERT INTO payme_processor(id,sealed,mode,merchant) SELECT 1,?,?,?
   WHERE (?=0 OR (NOT EXISTS(SELECT 1 FROM checkout_sessions WHERE state IN ('open','creating'))
     AND NOT EXISTS(SELECT 1 FROM recurring_billing WHERE stripe_subscription_id IS NOT NULL AND status<>'canceled')))
   ON CONFLICT(id) DO UPDATE SET sealed=excluded.sealed,mode=excluded.mode,merchant=excluded.merchant,updated_at=CURRENT_TIMESTAMP
   WHERE payme_processor.sealed=?`,
  )
    .bind(sealed, mode, account.id, Number(changesMerchant), stored?.sealed || "")
    .run();
  if (!result.meta.changes)
    return error(
      "The connection changed or has active payments. Review the existing merchant and open authorizations.",
      409,
    );
  return json({ saved: true, mode });
}
