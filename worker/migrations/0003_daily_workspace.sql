-- Existing customers and pending schedules retain their IDs.
ALTER TABLE customers ADD COLUMN legacy_id TEXT;
ALTER TABLE customers ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN phone_key TEXT NOT NULL DEFAULT '';
UPDATE customers SET phone_key = replace(replace(replace(replace(replace(replace(COALESCE(phone,''),'+',''),'(',''),')',''),'-',''),' ',''),'.','');
UPDATE customers SET phone_key = '1' || phone_key WHERE length(phone_key) = 10;
CREATE INDEX customers_phone_key ON customers(phone_key) WHERE phone_key <> '';
CREATE UNIQUE INDEX reception_customer_phone ON customers(phone_key) WHERE source='reception' AND phone_key<>'';
CREATE UNIQUE INDEX customers_legacy_id ON customers(legacy_id) WHERE legacy_id IS NOT NULL;

CREATE TABLE invoices (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id),
  reference TEXT NOT NULL UNIQUE, description TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  opening_credit_cents INTEGER NOT NULL DEFAULT 0 CHECK(opening_credit_cents >= 0 AND opening_credit_cents <= amount_cents),
  due_date TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid')),
  paid_at TEXT, payment_method TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX invoices_customer ON invoices(customer_id, created_at);
CREATE TABLE reception (
  id TEXT PRIMARY KEY, channel TEXT NOT NULL CHECK(channel IN ('call','sms','office')),
  customer_id TEXT REFERENCES customers(id), phone TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'message',
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','booked','done')),
  starts_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX reception_customer ON reception(customer_id, created_at);
CREATE UNIQUE INDEX reception_booked_slot ON reception(starts_at) WHERE status='booked';
CREATE TABLE imported_rows (id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE checkout_sessions (
  entity_id TEXT PRIMARY KEY, kind TEXT NOT NULL, attempt TEXT NOT NULL, session_id TEXT UNIQUE,
  checkout_url TEXT, expires_at INTEGER, state TEXT NOT NULL DEFAULT 'creating',
  parameters TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE subscription_receipts (
  provider_invoice TEXT PRIMARY KEY, billing_id TEXT NOT NULL REFERENCES recurring_billing(id),
  amount_cents INTEGER NOT NULL, paid_at TEXT NOT NULL
);
CREATE TRIGGER one_current_customer_schedule BEFORE INSERT ON recurring_billing
WHEN NEW.status<>'canceled' AND EXISTS (
  SELECT 1 FROM recurring_billing WHERE customer_id=NEW.customer_id AND status<>'canceled' AND id<>NEW.id
)
BEGIN
  SELECT RAISE(ABORT,'Customer already has a recurring schedule');
END;

CREATE TABLE estimate_email (
  estimate_id TEXT PRIMARY KEY REFERENCES estimates(id),
  recipient TEXT NOT NULL, recipient_name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','queued','sent'))
);
