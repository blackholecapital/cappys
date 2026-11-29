import type { Metrics } from "../../shared/model";
import { json } from "./http.ts";

const zone = "America/New_York";
const shopDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const offset = new Intl.DateTimeFormat("en-US", {
  timeZone: zone,
  timeZoneName: "longOffset",
});
function shopMidnight(date: string) {
  const utc = Date.parse(date + "T00:00:00Z");
  // Midnight in this shop is unique even on US daylight-saving transition days.
  const name = offset.formatToParts(utc).find((p) => p.type === "timeZoneName")!.value;
  const hours = Number(name.slice(3, 6));
  return new Date(utc - hours * 3600000).toISOString().slice(0, 19).replace("T", " ");
}
export async function dashboard(env: Env, now = new Date()) {
  const today = shopDate.format(now);
  const tomorrow = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
  const month = today.slice(0, 7) + "-01";
  const dayStart = shopMidnight(today),
    monthStart = shopMidnight(month),
    end = shopMidnight(tomorrow);
  // Date-only legacy receipts already represent a shop calendar date. Timed receipts are UTC.
  const within = (start: number, civil: number) =>
    "CASE WHEN length(stamp)=10 THEN stamp BETWEEN ?" +
    civil +
    " AND ?4 ELSE datetime(stamp)>=?" +
    start +
    " AND datetime(stamp)<?3 END";
  const [cash, invoices, plans, visits, upcoming, estimates, calls] = await env.DB.batch<
    Partial<Metrics>
  >([
    env.DB.prepare(
      `WITH receipts(amount,stamp) AS (
      SELECT amount_cents-opening_credit_cents-discount_cents,paid_at FROM invoices WHERE status='paid'
      UNION ALL SELECT amount_cents,paid_at FROM subscription_receipts
      UNION ALL SELECT amount_cents,updated_at FROM recurring_billing WHERE status='paid')
      SELECT coalesce(sum(CASE WHEN ${within(1, 4)} THEN amount ELSE 0 END),0) paid_today_cents,
             coalesce(sum(CASE WHEN ${within(2, 5)} THEN amount ELSE 0 END),0) paid_month_cents FROM receipts`,
    ).bind(dayStart, monthStart, end, today, month),
    env.DB.prepare(
      `SELECT count(*) invoice_count, count(*) FILTER (WHERE status='paid') paid_invoices,
      coalesce(sum(amount_cents-opening_credit_cents-discount_cents) FILTER (WHERE status='open'),0) receivable_cents,
      count(DISTINCT customer_id) FILTER (WHERE status='open' AND due_date<?) overdue_accounts FROM invoices`,
    ).bind(today),
    env.DB.prepare("SELECT count(*) active_plans FROM recurring_billing WHERE status='active'"),
    env.DB.prepare(
      "SELECT count(*) open_visits FROM reception WHERE status='booked' OR (status='new' AND kind='appointment')",
    ),
    env.DB.prepare(
      `SELECT coalesce(sum(n),0) coming_due_cents FROM (
      SELECT amount_cents-opening_credit_cents-discount_cents n FROM invoices WHERE status='open' AND due_date BETWEEN ?1 AND date(?1,'+6 days')
      UNION ALL SELECT amount_cents FROM recurring_billing WHERE status IN ('pending','setup_pending','active') AND date(next_bill_at) BETWEEN ?1 AND date(?1,'+6 days'))`,
    ).bind(today),
    env.DB.prepare(
      "SELECT count(*) open_estimates FROM estimates WHERE status IN ('draft','approved')",
    ),
    env.DB.prepare(
      `SELECT count(*) calls_answered FROM (
      SELECT coalesce(provider_call_id,id) FROM call_records WHERE status='answered' AND datetime(created_at)>=?1 AND datetime(created_at)<?2
      UNION SELECT id FROM reception WHERE channel='call' AND datetime(created_at)>=?1 AND datetime(created_at)<?2)`,
    ).bind(monthStart, end),
  ]);
  return json({
    metrics: Object.assign(
      {},
      ...[cash, invoices, plans, visits, upcoming, estimates, calls].map((r) => r.results[0]),
    ),
  });
}
