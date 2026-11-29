import type { Customer, Invoice } from "./model";
import { computeBasketTotals } from "./payme/basket";
import type { CouponType } from "./payme/types/coupon";

export const blankProfile = {
  company: "",
  first_name: "",
  last_name: "",
  title: "",
  alternate_phone: "",
  billing_email: "",
  address2: "",
  city: "",
  region: "",
  postal: "",
  country: "",
  billing_street: "",
  billing_address2: "",
  billing_city: "",
  billing_region: "",
  billing_postal: "",
  billing_country: "",
};
export type Profile = typeof blankProfile;
export function serviceAddress(c: Pick<Customer, "address" | "profile">) {
  const p = c.profile;
  return [
    c.address,
    p?.address2,
    [p?.city, p?.region, p?.postal].filter(Boolean).join(" "),
    p?.country,
  ]
    .filter(Boolean)
    .join(", ");
}
export function billingAddress(c: Pick<Customer, "address" | "profile">) {
  const p = c.profile;
  return p?.billing_street
    ? [
        p.billing_street,
        p.billing_address2,
        [p.billing_city, p.billing_region, p.billing_postal].filter(Boolean).join(" "),
        p.billing_country,
      ]
        .filter(Boolean)
        .join(", ")
    : serviceAddress(c);
}
export function contactName(p?: Partial<Profile>) {
  return [p?.first_name, p?.last_name].filter(Boolean).join(" ");
}
export const checkoutDefaults = {
  shop_name: "Cappy’s Electrical",
  email: "",
  phone: "",
  address: "",
  footer: "We repair everything",
  terms: "",
  due_days: 30,
  cards: true,
  coupons: true,
  manual: "",
  paypal: "",
  venmo: "",
};
export type CheckoutConfig = typeof checkoutDefaults;
export type Coupon = {
  id: string;
  code: string;
  type: CouponType;
  value: number;
  active: number;
  expiry: string;
  max_uses: number;
  uses: number;
  revision: number;
};
export type Offer = {
  id: string;
  name: string;
  description: string;
  amount_cents: number;
  interval: string;
  active: number;
  revision: number;
};
export type Line = { description: string; qty: number; unit_cents: number };
export type InvoiceDetails = {
  tax_cents?: number;
  customer?: string;
  company?: string;
  contact?: string;
  address?: string;
  email?: string;
  service?: string;
  po?: string;
  notes?: string;
  shop?: Pick<CheckoutConfig, "shop_name" | "email" | "phone" | "address" | "footer">;
};
export type Engine = {
  config: CheckoutConfig;
  version: number;
  coupons: Coupon[];
  offers: Offer[];
  processor: { ready: boolean; can_setup: boolean; mode: string; merchant: string };
};
export const cadenceLabels: Record<string, string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  "6_months": "Every six months",
  yearly: "Yearly",
};
export const cadence = (v: string) => cadenceLabels[v] || v;
export const normalizeCode = (s: string) => s.trim().toUpperCase();
export const shopDay = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export function fromDecimal(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return NaN;
  const [whole, frac = ""] = value.trim().split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}
export const lineTotal = (l: Line) => Math.round((Math.round(l.qty * 100) * l.unit_cents) / 100);
export function totals(lines: Line[], discount = 0) {
  // PayMe's basket takes integer cents here. Each quantity is extended and rounded once per invoice line.
  return computeBasketTotals(
    lines.map((l, i) => ({
      id: String(i),
      name: l.description,
      currency: "usd",
      unitPrice: lineTotal(l),
      qty: 1,
    })),
    discount,
  );
}
export const invoiceLines = (i: Invoice): Line[] =>
  i.lines?.length
    ? i.lines
    : [{ description: i.description, qty: 1, unit_cents: i.gross_cents ?? i.amount_cents }];
export function couponAmount(c: Coupon, subtotal: number, day = shopDay()) {
  if (!c.active) throw Error("Coupon is inactive.");
  if (c.expiry && c.expiry < day) throw Error("Coupon expired.");
  if (c.max_uses > 0 && c.uses >= c.max_uses) throw Error("Coupon usage limit reached.");
  // PayMe fixed or percent, stored as cents or hundredths of one percent.
  return Math.min(
    subtotal,
    c.type === "percent" ? Math.round((subtotal * c.value) / 10000) : c.value,
  );
}
export type GuestOrder = {
  kind: "invoice" | "recurring";
  reference: string;
  description: string;
  lines: Line[];
  subtotal: number;
  tax: number;
  credit: number;
  discount: number;
  total: number;
  code: string;
  interval: string;
  due: string;
  status: string;
  selection_code: string;
  can_pay: boolean;
  can_coupon: boolean;
  settings: CheckoutConfig;
};
