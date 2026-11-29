import type { Profile, Line, InvoiceDetails } from "./business";
export const defaultSettings = {
  assistant: {
    personality: "Friendly, patient and direct. Speak plainly and keep answers short.",
    voice: "vale",
    has_avatar: false,
  },
  receptionist: {
    enabled: false,
    sms: false,
    appointments: false,
    ai_triage: false,
    phone: "",
    greeting: "Thanks for calling Cappy’s Electrical. How can we help you?",
    sms_reply: "Thanks for texting Cappy’s Electrical. We have your message and will follow up.",
  },
};
export type Settings = typeof defaultSettings;
export type Connections = {
  payments: boolean;
  assistant: boolean;
  last_call: string | null;
  last_sms: string | null;
};
export type Customer = {
  profile?: Partial<Profile>;
  legacy_id?: string | null;
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string;
  notes: string;
  amount_cents: number;
  billing_status: string;
};
export type Estimate = {
  id: string;
  customer_id?: string;
  customer_name?: string;
  customer_email?: string;
  summary: string;
  total_cents: number;
  status: string;
  created_at: string;
  emailed_at?: string;
  email_state?: string;
};
export type Billing = {
  plan_name?: string;
  offer_id?: string | null;
  id: string;
  customer_id: string;
  customer_name: string;
  customer_email?: string;
  customer_address: string;
  amount_cents: number;
  interval: string;
  next_bill_at?: string;
  status: string;
};
export type Invoice = {
  lines?: Line[];
  details?: InvoiceDetails;
  gross_cents?: number;
  discount_cents?: number;
  coupon_code?: string;
  created_at?: string;
  id: string;
  customer_id: string;
  customer_name: string;
  reference: string;
  description: string;
  amount_cents: number;
  opening_credit_cents: number;
  due_date: string | null;
  paid_at: string | null;
  status: string;
};
export type Reception = {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  phone: string;
  channel: "call" | "sms" | "office";
  message: string;
  kind: string;
  status: "new" | "booked" | "done";
  starts_at: string | null;
  created_at: string;
};
export type Metrics = {
  paid_today_cents: number;
  active_plans: number;
  paid_invoices: number;
  invoice_count: number;
  receivable_cents: number;
  overdue_accounts: number;
  open_visits: number;
  paid_month_cents: number;
  coming_due_cents: number;
  open_estimates: number;
  calls_answered: number;
};
export const intervals = ["weekly", "monthly", "quarterly", "6_months", "yearly"];
export function phoneKey(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? "1" + digits : digits;
}
export function isoDate(s: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(s)) return false;
  const date = new Date(s + "T12:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === s;
}
export function validAmount(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 99999999;
}
