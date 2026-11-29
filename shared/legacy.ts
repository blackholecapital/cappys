import { intervals, isoDate, validAmount } from "./model";

export const fields = {
  legacy: ["Customer ID", "Account number", "Customer number", "Client ID", "Account #"],
  name: ["Customer name", "Name", "Customer", "Company", "Company name", "Bill to", "Client name"],
  company: ["Company", "Company name", "Business name", "Organization"],
  title: ["Job title", "Contact role", "Department"],
  alternate_phone: ["Alternate phone", "Secondary phone"],
  billing_email: ["Billing email", "Accounts payable email"],
  address2: ["Address 2", "Unit", "Suite"],
  country: ["Country", "Service country"],
  billing_street: ["Billing address", "Billing street", "Bill to street"],
  billing_address2: ["Billing address 2", "Billing suite"],
  billing_city: ["Billing city"],
  billing_region: ["Billing state", "Billing province"],
  billing_postal: ["Billing ZIP", "Billing postal code"],
  billing_country: ["Billing country"],
  first: ["First name", "Given name", "Contact first name"],
  last: ["Last name", "Surname", "Contact last name"],
  email: ["Email", "Email address", "E-mail"],
  phone: ["Phone", "Telephone", "Phone number", "Mobile"],
  address: ["Address", "Service address", "Billing address", "Street", "Address 1"],
  city: ["City", "Town"],
  state: ["State", "Province"],
  zip: ["ZIP", "Postal code", "Zip code"],
  reference: ["Invoice number", "Invoice #", "Invoice ID", "Invoice no"],
  summary: ["Description", "Service description", "Memo"],
  notes: ["Customer notes", "Notes"],
  invoice: ["Invoice amount", "Invoice total", "Original amount", "Original total"],
  balance: [
    "Balance",
    "Balance due",
    "Amount due",
    "Total due",
    "Open balance",
    "Remaining balance",
  ],
  recurring: ["Recurring amount", "Monthly amount", "Monthly charge", "Recurring charge"],
  amount: ["Amount"],
  interval: ["Frequency", "Interval", "Cadence"],
  due: ["Due date", "Invoice due date"],
  next: ["Next bill date", "Next billing date", "Next due"],
  status: ["Status", "Payment status", "Invoice status", "Billing status"],
  paid: ["Payment date", "Paid date", "Date paid"],
} as const;
export type Field = keyof typeof fields;
export type Mapping = Partial<Record<Field, number>>;
export type LegacyRow = Record<Field, string>;
export type Imported = {
  legacy: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  reference: string;
  summary: string;
  notes: string;
  credit: number;
  invoice: number;
  recurring: number;
  interval: string;
  due: string;
  next: string;
  paid: boolean;
  paidDate: string;
};
const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export function guessMapping(headers: string[]): Mapping {
  const normalized = headers.map(clean);
  const mapping: Mapping = {};
  for (const field of Object.keys(fields) as Field[]) {
    const index = normalized.findIndex((h) => fields[field].some((alias) => clean(alias) === h));
    if (index >= 0) mapping[field] = index;
  }
  return mapping;
}
export function mapRow(row: string[], mapping: Mapping): LegacyRow {
  return Object.fromEntries(
    Object.keys(fields).map((k) => [k, (row[mapping[k as Field] ?? -1] || "").trim()]),
  ) as LegacyRow;
}
export function parseFile(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  // Count separators outside quotation marks in the header.
  const header = text.split(/[\r\n]/, 1)[0].replace(/"(?:[^"]|"")*"/g, "");
  const delimiter = [",", "\t", ";"].sort(
    (a, b) => header.split(b).length - header.split(a).length,
  )[0];
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    inside = false,
    closed = false;
  function finishField() {
    row.push(field.trim());
    field = "";
    closed = false;
  }
  function finishRow() {
    finishField();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inside) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inside = false;
        closed = true;
      }
    } else if (c === delimiter) finishField();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      finishRow();
    } else if (c === '"' && !field && !closed) inside = true;
    else if ((closed && c.trim()) || c === '"')
      throw new Error("Check the quotation marks near record " + (rows.length + 1) + ".");
    else field += c;
  }
  if (inside) throw new Error("A quoted field is missing its closing quotation mark.");
  finishRow();
  if (rows.length < 2) throw new Error("Choose a file with column names and at least one record.");
  if (rows[0].length > 150) throw new Error("The file exceeds 150 columns.");
  return rows;
}
function parseAmount(raw: string) {
  if (!raw) return 0;
  const value = raw.replace(/^\$\s*/, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value))
    throw new Error("Check the dollar amount.");
  const n = Math.round(Number(value.replace(/,/g, "")) * 100);
  if (n !== 0 && !validAmount(n)) throw new Error("Amount exceeds the supported range.");
  return n;
}
function parseDate(value: string) {
  if (!value) return "";
  const parts = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = parts
    ? [parts[3], parts[1].padStart(2, "0"), parts[2].padStart(2, "0")].join("-")
    : value;
  if (!isoDate(iso)) throw new Error("Use a date like 11/28/2026 or 2026-11-28.");
  return iso;
}
export function normalizeRow(input: Partial<LegacyRow>): Imported {
  const data = {} as LegacyRow;
  for (const key of Object.keys(fields) as Field[]) {
    if (input[key] != null && typeof input[key] !== "string")
      throw new Error("Invalid column value.");
    data[key] = (input[key] || "").trim();
    if (data[key].length > 1200) throw new Error("A field exceeds 1,200 characters.");
  }
  const name = data.name || data.company || [data.first, data.last].filter(Boolean).join(" ");
  if (!name) throw new Error("Customer name is missing.");
  const email = data.email.toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error("Check the email address.");
  const freq = data.interval.toLowerCase();
  const interval =
    (
      {
        month: "monthly",
        week: "weekly",
        quarter: "quarterly",
        annual: "yearly",
        annually: "yearly",
        year: "yearly",
      } as Record<string, string>
    )[freq] ||
    freq ||
    "monthly";
  const genericInvoice = !!(data.reference || data.due);
  if (data.amount && !genericInvoice && !freq)
    throw new Error("Map Amount to Invoice amount or Recurring amount.");
  const face = data.invoice || (genericInvoice ? data.amount : "") || data.balance;
  const invoice = parseAmount(face),
    balance = data.balance ? parseAmount(data.balance) : undefined;
  const markedPaid = /^(paid|paid in full)$/i.test(data.status);
  if (balance !== undefined && balance > invoice)
    throw new Error("Remaining balance exceeds the invoice total.");
  if (markedPaid && balance) throw new Error("Paid status conflicts with the remaining balance.");
  if (
    /^(partial|partially paid)$/i.test(data.status) &&
    (balance === undefined || !balance || balance >= invoice)
  )
    throw new Error("A partial payment needs an original amount and a lower remaining balance.");
  const paid = markedPaid || (invoice > 0 && balance === 0);
  const credit = invoice && !paid && balance !== undefined ? invoice - balance : 0;
  const recurring = parseAmount(data.recurring || (!genericInvoice ? data.amount : ""));
  if ((data.reference || data.due) && !invoice)
    throw new Error("An invoice needs its original positive amount.");
  if (recurring && !intervals.includes(interval))
    throw new Error("Choose a supported recurring frequency.");
  if (
    invoice &&
    data.status &&
    !/^(open|unpaid|due|past due|overdue|outstanding|paid|paid in full|partial|partially paid)$/i.test(
      data.status,
    )
  )
    throw new Error("Review the invoice status before importing.");
  return {
    legacy: data.legacy,
    name,
    email,
    phone: data.phone,
    address: [data.address, data.city, data.state, data.zip].filter(Boolean).join(", "),
    reference: data.reference,
    notes: data.notes,
    credit,
    summary: data.summary || "Imported invoice",
    invoice,
    recurring,
    interval,
    due: parseDate(data.due),
    next: parseDate(data.next),
    paid,
    paidDate: parseDate(data.paid),
  };
}
