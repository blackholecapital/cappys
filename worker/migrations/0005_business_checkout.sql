ALTER TABLE customers ADD COLUMN profile_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE invoices ADD COLUMN lines_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE invoices ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE invoices ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0 CHECK(discount_cents>=0 AND discount_cents<=amount_cents-opening_credit_cents);
ALTER TABLE invoices ADD COLUMN coupon_code TEXT NOT NULL DEFAULT '';
ALTER TABLE recurring_billing ADD COLUMN plan_name TEXT NOT NULL DEFAULT '';
ALTER TABLE recurring_billing ADD COLUMN offer_id TEXT;
ALTER TABLE checkout_sessions ADD COLUMN promo_code TEXT NOT NULL DEFAULT '';
ALTER TABLE checkout_sessions ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;

CREATE TABLE payme_coupons (
 id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE COLLATE NOCASE,type TEXT NOT NULL CHECK(type IN ('fixed','percent')),
 value INTEGER NOT NULL CHECK(value>0),active INTEGER NOT NULL DEFAULT 1,expiry TEXT NOT NULL DEFAULT '',
 max_uses INTEGER NOT NULL DEFAULT 0 CHECK(max_uses>=0),revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE payme_redemptions (
 entity_id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES payme_coupons(id),
 revision INTEGER NOT NULL,attempt TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('held','used')),
 discount_cents INTEGER NOT NULL CHECK(discount_cents>0)
);
CREATE INDEX payme_coupon_uses ON payme_redemptions(coupon_id);
CREATE TRIGGER payme_coupon_capacity BEFORE INSERT ON payme_redemptions
WHEN NOT EXISTS(SELECT 1 FROM payme_coupons c WHERE c.id=NEW.coupon_id AND c.active=1 AND c.revision=NEW.revision
 AND (c.max_uses=0 OR (SELECT count(*) FROM payme_redemptions r WHERE r.coupon_id=c.id)<c.max_uses))
BEGIN SELECT RAISE(ABORT,'Coupon changed or usage limit reached'); END;
CREATE TABLE payme_offers (
 id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
 interval TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE payme_links (
 entity_id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('invoice','recurring')),
 token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE payme_processor (
 id INTEGER PRIMARY KEY CHECK(id=1),sealed TEXT NOT NULL,mode TEXT NOT NULL CHECK(mode IN ('test','live')),
 merchant TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
