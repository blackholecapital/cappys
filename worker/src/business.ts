import {
  blankProfile,
  billingAddress,
  checkoutDefaults,
  contactName,
  serviceAddress,
  type CheckoutConfig,
  type Profile,
} from "../../shared/business";
import type { Customer, Invoice } from "../../shared/model";
import { InputError } from "./http";

export const customerCols =
  "id,name,email,phone,address,amount_cents,billing_status,notes,legacy_id,profile_json";
export function customerRecord(row: Record<string, unknown>) {
  const { profile_json, ...fields } = row;
  return { ...fields, profile: JSON.parse(String(profile_json || "{}")) } as Customer;
}
export function profile(input: unknown): Profile {
  if (input != null && (typeof input !== "object" || Array.isArray(input)))
    throw new InputError("Check the company and address fields.");
  const p = { ...blankProfile },
    data = (input ?? {}) as Partial<Profile>;
  for (const k of Object.keys(p) as (keyof Profile)[]) {
    const v = data[k] ?? "";
    if (typeof v !== "string" || v.length > 320)
      throw new InputError("A contact or address field is too long.");
    p[k] = v.trim();
  }
  if (p.billing_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.billing_email))
    throw new InputError("Check the billing email.");
  return p;
}
export async function shopConfig(env: Env) {
  const r = await env.DB.prepare(
    "SELECT value_json FROM settings WHERE key='payme_checkout'",
  ).first<{ value_json: string }>();
  const saved = r ? JSON.parse(r.value_json) : {};
  return {
    version: Number(saved.version || 0),
    config: { ...checkoutDefaults, ...saved.config } as CheckoutConfig,
  };
}
export function invoiceRecord(row: Record<string, unknown>): Invoice {
  const { lines_json, details_json, profile_json, address, email, ...rest } = row;
  const c = customerRecord({ name: rest.customer_name, address, email, profile_json });
  const stored = JSON.parse(String(details_json || "{}"));
  return {
    ...rest,
    amount_cents: Number(rest.amount_cents) - Number(rest.discount_cents || 0),
    gross_cents: Number(rest.amount_cents),
    lines: JSON.parse(String(lines_json || "[]")),
    details: {
      customer: c.name,
      company: c.profile?.company,
      contact: contactName(c.profile),
      address: billingAddress(c),
      service: serviceAddress(c),
      email: c.profile?.billing_email || c.email,
      ...stored,
    },
  } as Invoice;
}
export const invoiceSelect =
  "SELECT i.*,c.name customer_name,c.profile_json,c.address,c.email FROM invoices i JOIN customers c ON c.id=i.customer_id";
