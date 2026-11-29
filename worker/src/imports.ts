import { profile } from "./business";
import {
  guessMapping,
  mapRow,
  normalizeRow,
  parseFile,
  type Imported,
  type LegacyRow,
} from "../../shared/legacy";
import { phoneKey } from "../../shared/model";
import { error, json, readJson } from "./http";

async function digest(parts: unknown): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(parts)),
  );
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
type Match = {
  id: string;
  legacy_id: string | null;
  name: string;
  email: string | null;
  phone_key: string;
  address: string;
};
async function writeRow(env: Env, row: Imported, source: Partial<LegacyRow>) {
  const mapped = profile({
    ...source,
    first_name: source.first,
    last_name: source.last,
    region: source.state,
    postal: source.zip,
  });
  const importedProfile = Object.fromEntries(Object.entries(mapped).filter(([, v]) => v));
  const street = (source.address || "").trim();
  const key = await digest(row);
  if (await env.DB.prepare("SELECT id FROM imported_rows WHERE id=?").bind(key).first())
    return "skipped";
  const phone = phoneKey(row.phone);
  const matches = (
    await env.DB.prepare(
      `SELECT id,legacy_id,name,email,phone_key,address FROM customers WHERE
    (legacy_id=? AND ?<>'') OR (lower(email)=? AND ?<>'') OR
    (lower(name)=lower(?) AND ( (?<>'' AND phone_key=?) OR (?<>'' AND (lower(address)=lower(?) OR (lower(address)=lower(?) AND lower(coalesce(json_extract(profile_json,'$.city'),''))=lower(?) AND lower(coalesce(json_extract(profile_json,'$.postal'),''))=lower(?)))) OR (?='' AND ?='' AND ?='' AND ?='') ))
    LIMIT 3`,
    )
      .bind(
        row.legacy,
        row.legacy,
        row.email,
        row.email,
        row.name,
        phone,
        phone,
        row.address,
        row.address,
        street,
        mapped.city,
        mapped.postal,
        row.legacy,
        row.email,
        phone,
        row.address,
      )
      .all<Match>()
  ).results;
  if (
    matches.length > 1 ||
    (matches[0]?.legacy_id && row.legacy && matches[0].legacy_id !== row.legacy)
  )
    throw new Error("Customer identifiers match different records.");
  const identity =
    row.legacy || row.email || [row.name.toLowerCase(), phone, row.address.toLowerCase()].join("|");
  const customerId = matches[0]?.id || "legacy-" + (await digest(identity));
  const db = env.DB;
  const statements = [
    db
      .prepare(
        `INSERT INTO customers(id,legacy_id,name,email,phone,phone_key,address,notes,source,profile_json)
    VALUES (?,?,?,?,?,?,?,?,'csv',?) ON CONFLICT(id) DO UPDATE SET
    legacy_id=coalesce(customers.legacy_id,excluded.legacy_id), email=coalesce(nullif(customers.email,''),excluded.email),
    phone=coalesce(nullif(customers.phone,''),excluded.phone), phone_key=coalesce(nullif(customers.phone_key,''),excluded.phone_key),
    notes=coalesce(nullif(customers.notes,''),excluded.notes), address=coalesce(nullif(customers.address,''),excluded.address),
    profile_json=json_patch(excluded.profile_json,coalesce((SELECT json_group_object(key,value) FROM json_each(customers.profile_json) WHERE value<>''),'{}'))`,
      )
      .bind(
        customerId,
        row.legacy || null,
        row.name,
        row.email || null,
        row.phone || null,
        phone,
        street,
        row.notes,
        JSON.stringify(importedProfile),
      ),
  ];
  if (row.invoice) {
    const ref = row.reference || "IMP-" + key.slice(0, 12).toUpperCase();
    const old = await db
      .prepare(
        "SELECT customer_id,amount_cents,due_date,status,opening_credit_cents FROM invoices WHERE reference=?",
      )
      .bind(ref)
      .first<{
        customer_id: string;
        amount_cents: number;
        due_date: string | null;
        status: string;
        opening_credit_cents: number;
      }>();
    if (
      old &&
      (old.customer_id !== customerId ||
        old.amount_cents !== row.invoice ||
        old.opening_credit_cents !== row.credit ||
        (old.due_date || "") !== row.due ||
        old.status !== (row.paid ? "paid" : "open"))
    )
      throw new Error("Invoice number conflicts with an existing invoice.");
    if (!old)
      statements.push(
        db
          .prepare(
            "INSERT INTO invoices(id, customer_id, reference, description, amount_cents, opening_credit_cents, due_date, status, paid_at, payment_method) VALUES (?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            crypto.randomUUID(),
            customerId,
            ref,
            row.summary,
            row.invoice,
            row.credit,
            row.due || null,
            row.paid ? "paid" : "open",
            row.paid ? row.paidDate || null : null,
            row.paid ? "legacy" : null,
          ),
      );
  }
  if (row.recurring) {
    const id = "schedule-" + (await digest([customerId, row.recurring, row.interval, row.next]));
    const old = await db
      .prepare("SELECT id FROM recurring_billing WHERE customer_id=? AND status<>'canceled'")
      .bind(customerId)
      .first<{ id: string }>();
    if (old && old.id !== id)
      throw new Error(
        "This customer already has a different recurring schedule. Review it in Billing.",
      );
    statements.push(
      db
        .prepare(
          "INSERT INTO recurring_billing(id,customer_id,amount_cents,interval,next_bill_at,status) VALUES (?,?,?,?,?,'pending') ON CONFLICT(id) DO NOTHING",
        )
        .bind(id, customerId, row.recurring, row.interval, row.next || null),
    );
    if (!old)
      statements.push(
        db
          .prepare("UPDATE customers SET amount_cents=?, billing_status='pending' WHERE id=?")
          .bind(row.recurring, customerId),
      );
  }
  statements.push(db.prepare("INSERT INTO imported_rows(id) VALUES (?)").bind(key));
  try {
    await db.batch(statements);
  } catch (err) {
    if (await db.prepare("SELECT id FROM imported_rows WHERE id=?").bind(key).first())
      return "skipped";
    if (/already has a recurring schedule/i.test(String(err)))
      throw new Error(
        "This customer already has a different recurring schedule. Review it in Billing.",
      );
    if (/unique constraint/i.test(String(err)))
      throw new Error("Duplicate invoice or customer identifier. Review the existing record.");
    throw err;
  }
  return "imported";
}
export async function importCustomers(request: Request, env: Env) {
  let rows: Partial<LegacyRow>[];
  if (request.headers.get("content-type")?.includes("application/json")) {
    const input = await readJson<{ rows: Partial<LegacyRow>[] }>(request, 256000);
    rows = input.rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 10)
      return error("Send 1 to 10 reviewed records per batch.");
  } else {
    const content = await request.text();
    if (new TextEncoder().encode(content).length > 2000000)
      return error("Use a file of 2 MB or less.", 413);
    try {
      const [headers, ...records] = parseFile(content),
        mapping = guessMapping(headers);
      // The original raw endpoint accepted Amount as the recurring charge.
      if (
        mapping.amount !== undefined &&
        mapping.reference === undefined &&
        mapping.due === undefined &&
        mapping.recurring === undefined
      ) {
        mapping.recurring = mapping.amount;
        delete mapping.amount;
      }
      rows = records.map((row) => mapRow(row, mapping));
    } catch (e) {
      return error((e as Error).message);
    }
  }
  let imported = 0,
    skipped = 0;
  const issues: { record: number; reason: string }[] = [];
  for (const [i, input] of rows.entries()) {
    let record: Imported;
    try {
      record = normalizeRow(input);
    } catch (err) {
      issues.push({ record: i + 1, reason: (err as Error).message });
      continue;
    }
    try {
      if ((await writeRow(env, record, input)) === "skipped") skipped++;
      else imported++;
    } catch (err) {
      if (
        !/^(Customer identifiers|Invoice number|This customer|Duplicate invoice|Check the billing email|A contact or address field)/.test(
          (err as Error).message,
        )
      )
        throw err;
      issues.push({ record: i + 1, reason: (err as Error).message });
    }
  }
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO imports(id,imported_count,rejected_count) VALUES (?,?,?)")
    .bind(id, imported, issues.length)
    .run();
  return json({ import_id: id, imported, skipped, rejected: issues.length, issues });
}
