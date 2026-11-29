import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { workspace } from "./helpers/workspace.mjs";

let app, customer;
const original = {
  name: "Juniper Fixture Co.",
  phone: "+15550100110",
  email: "office@example.test",
  address: "18 Main Street",
  notes: "Private gate note",
  profile: {
    company: "Juniper Fixture Co.",
    first_name: "Jordan",
    last_name: "Reed",
    title: "Manager",
    alternate_phone: "+15550100111",
    billing_email: "accounts@example.test",
    address2: "Bay B",
    city: "Hudson",
    region: "MA",
    postal: "01749",
    billing_street: "60 Maple Road",
    billing_address2: "Attn AP",
    billing_city: "Concord",
    billing_region: "MA",
    billing_postal: "01742",
  },
};
async function data(response) {
  const body = await response.json();
  assert.ok(response.ok, JSON.stringify(body));
  return body;
}
const save = (p, b, m) => app.send("/api/" + p, b, m).then(data);
const get = (p) => app.fetch("/api/" + p).then(data);
const coupon = (code, extra = {}) =>
  save("checkout/coupons", {
    code,
    type: "percent",
    value: 1000,
    active: 1,
    expiry: "",
    max_uses: 0,
    ...extra,
  });
const invoice = (amount = 10000) =>
  save("invoices", { customer_id: customer, description: "Bench service", amount_cents: amount });
async function publicLink(id, kind = "invoice") {
  const { url } = await save("checkout/links", { id, kind });
  return "/api/public/checkout/" + new URL(url).hash.slice(5);
}
const guest = (path, op, code = "") =>
  app.fetch(
    path + (op ? "/" + op : ""),
    op
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code }),
        }
      : {},
    false,
  );
before(async () => {
  app = await workspace();
  customer = (await save("customers", original)).customer.id;
});
after(async () => {
  await app?.dispose();
});
test("company contacts round trip, and older clients can edit without erasing the profile", async () => {
  const record = (await get("customers/" + customer)).customer;
  for (const [key, value] of Object.entries(original.profile))
    assert.equal(record.profile[key], value);
  const { profile, ...legacy } = original;
  await save("customers/" + customer, { ...legacy, notes: "Private gate note" }, "PATCH");
  assert.equal(
    (await get("customers/" + customer)).customer.profile.billing_email,
    profile.billing_email,
  );
  assert.equal(
    (
      await app.send("/api/customers", {
        ...original,
        name: "Invalid",
        email: "",
        profile: { billing_email: "broken" },
      })
    ).status,
    400,
  );
});
test("PayMe settings require an owner, preserve independent edits and prevent stale overwrites", async () => {
  assert.equal((await app.fetch("/api/checkout", {}, false)).status, 401);
  const { config, version } = await get("checkout");
  await save("checkout/preferences", {
    version,
    config: {
      ...config,
      shop_name: "Cappy’s Fixture Shop",
      manual: "Checks accepted at the shop.",
      due_days: 15,
    },
  });
  assert.equal((await app.send("/api/checkout/preferences", { config, version })).status, 409);
  assert.equal((await get("checkout")).config.due_days, 15);
});
test("fractional invoice lines, tax and coupons agree on the record and guest copy; issuance is retry-safe", async () => {
  await coupon(" shop10 ", { max_uses: 1 });
  const body = {
    id: crypto.randomUUID(),
    customer_id: customer,
    lines: [
      { description: "Panel labor", qty: 1.5, unit_cents: 9555 },
      { description: "GFCI outlet", qty: 2, unit_cents: 1475 },
    ],
    tax_cents: 495,
    coupon_code: "shop10",
    po: "Private PO",
    notes: "Invoice notes",
    due_date: "2027-02-15",
  };
  const issued = await save("invoices", body);
  assert.deepEqual(await save("invoices", body), issued);
  assert.equal((await app.send("/api/invoices", { ...body, notes: "different" })).status, 409);
  assert.equal((await app.send("/api/invoices", { ...body, id: crypto.randomUUID() })).status, 400);
  const { invoices } = await get("customers/" + customer),
    i = invoices.find((x) => x.id === issued.id);
  assert.equal(i.gross_cents, 17778);
  assert.equal(i.discount_cents, 1728);
  assert.equal(i.amount_cents, 16050);
  assert.deepEqual(i.lines, body.lines);
  assert.match(i.details.address, /60 Maple Road/);
  assert.equal(i.details.email, "accounts@example.test");
  assert.equal(i.details.shop.shop_name, "Cappy’s Fixture Shop");
  await save(
    "customers/" + customer,
    { ...original, profile: { ...original.profile, billing_street: "99 New" } },
    "PATCH",
  );
  assert.match(
    (await get("invoices")).invoices.find((x) => x.id === i.id).details.address,
    /60 Maple Road/,
  );
  const path = await publicLink(i.id),
    order = await data(await guest(path));
  assert.equal(order.total, 16050);
  assert.equal(order.code, "SHOP10");
  assert.deepEqual(order.lines, body.lines);
  assert.equal(order.can_coupon, false);
  assert.doesNotMatch(
    JSON.stringify(order),
    /accounts@example|Private gate note|Private PO|60 Maple Road|Jordan Reed/,
  );
  const { coupons } = await get("checkout");
  assert.equal(coupons.find((c) => c.code === "SHOP10").uses, 1);
  await save("checkout/links/revoke", { kind: "invoice", id: i.id });
  assert.equal((await guest(path)).status, 404);
});
test("guest coupon limits are atomic across bills and a signed, correctly priced receipt consumes a single use", async () => {
  await coupon("LASTONE", { type: "fixed", value: 1750, max_uses: 1 });
  const ids = [(await invoice()).id, (await invoice()).id];
  const paths = await Promise.all(ids.map((id) => publicLink(id)));
  for (const p of paths) {
    const q = await data(await guest(p, "quote", "lastone"));
    assert.equal(q.total, 8250);
    assert.equal(q.can_coupon, true);
  }
  const started = await Promise.all(paths.map((p) => guest(p, "start", "lastone")));
  assert.equal(started.filter((r) => r.ok).length, 1);
  const ix = started.findIndex((r) => r.ok),
    id = ids[ix],
    p = paths[ix];
  const session = [...app.sessions.values()].find((s) => s.metadata.entity_id === id);
  assert.equal(session.amount_total, 8250);
  const held = await data(await guest(p));
  assert.equal(held.selection_code, "LASTONE");
  assert.equal(held.total, 8250);
  assert.equal(held.can_coupon, false);
  assert.equal((await guest(p, "start", "")).status, 409);
  const cash = async () => (await get("dashboard")).metrics.paid_month_cents;
  const before = await cash();
  assert.equal(
    (
      await app.stripeEvent("checkout.session.completed", {
        ...session,
        payment_status: "paid",
        amount_total: 1,
      })
    ).status,
    409,
  );
  assert.equal(await cash(), before);
  await data(
    await app.stripeEvent("checkout.session.completed", { ...session, payment_status: "unpaid" }),
  );
  for (let n = 0; n < 2; n++)
    await data(
      await app.stripeEvent("checkout.session.async_payment_succeeded", {
        ...session,
        payment_status: "paid",
      }),
    );
  assert.equal(await cash(), before + 8250);
  assert.equal((await data(await guest(p))).status, "paid");
  await data(await app.stripeEvent("checkout.session.expired", session));
  assert.equal(
    (await app.db.prepare("SELECT state FROM payme_redemptions WHERE entity_id=?").bind(id).first())
      .state,
    "used",
  );
});
test("closing an unpaid session returns its coupon to the shop, and a free invoice requires no processor", async () => {
  await coupon("RETURN", { value: 1000, max_uses: 1 });
  const first = await invoice(),
    p = await publicLink(first.id);
  await data(await guest(p, "start", "return"));
  await save("checkout/links/revoke", { id: first.id, kind: "invoice" });
  assert.equal((await get("checkout")).coupons.find((c) => c.code === "RETURN").uses, 0);
  await coupon("COURTESY", { value: 10000, max_uses: 1 });
  const free = await invoice(),
    path = await publicLink(free.id);
  const beforeCash = (await get("dashboard")).metrics.paid_month_cents,
    requests = app.requests.length;
  assert.equal((await data(await guest(path, "start", "courtesy"))).settled, true);
  assert.equal(app.requests.length, requests);
  const i = (await get("invoices")).invoices.find((x) => x.id === free.id);
  assert.equal(i.status, "paid");
  assert.equal(i.amount_cents, 0);
  assert.equal((await get("dashboard")).metrics.paid_month_cents, beforeCash);
});
test("six-month plans carry their authorized discounted price into the CRM and can be archived", async () => {
  const offerInput = {
    name: "Panel inspection",
    description: "A maintenance visit",
    amount_cents: 25000,
    interval: "6_months",
    active: 1,
  };
  const offer = await save("checkout/offers", offerInput),
    schedule = {
      customer_id: customer,
      amount_cents: 25000,
      interval: "6_months",
      offer_id: offer.id,
    };
  assert.equal((await app.send("/api/billing", { ...schedule, amount_cents: 5000 })).status, 409);
  const { billing_id } = await save("billing", schedule);
  const p = await publicLink(billing_id, "recurring");
  await coupon("SERVICE", { type: "fixed", value: 2500 });
  const order = await data(await guest(p, "quote", "service"));
  assert.equal(order.total, 22500);
  assert.equal(order.interval, "6_months");
  await data(await guest(p, "start", "SERVICE"));
  const session = [...app.sessions.values()].find((s) => s.metadata.entity_id === billing_id);
  const { parameters } = await app.db
    .prepare("SELECT parameters FROM checkout_sessions WHERE entity_id=?")
    .bind(billing_id)
    .first();
  assert.deepEqual(JSON.parse(parameters).line_items[0].price_data.recurring, {
    interval: "month",
    interval_count: 6,
  });
  const subscription = {
    id: "sub_semiannual",
    metadata: session.metadata,
    status: "active",
    items: {
      data: [
        {
          current_period_end: Math.floor(Date.now() / 1000) + 86400 * 180,
          price: {
            currency: "usd",
            unit_amount: 22500,
            recurring: { interval: "month", interval_count: 6 },
          },
        },
      ],
    },
  };
  app.subscriptions.set(subscription.id, subscription);
  await data(
    await app.stripeEvent("checkout.session.completed", {
      ...session,
      subscription: subscription.id,
    }),
  );
  const bill = (await get("customers/" + customer)).billing[0];
  assert.equal(bill.amount_cents, 22500);
  assert.equal(bill.status, "active");
  assert.equal(bill.plan_name, offerInput.name);
  const saved = (await get("checkout")).offers.find((v) => v.id === offer.id);
  await save("checkout/offers", { ...saved, active: 0 });
  assert.equal((await app.send("/api/checkout/offers", { ...saved, active: 1 })).status, 409);
});
test("invalid or expired coupons and oversized quantities do not create a charge", async () => {
  const i = await invoice(),
    p = await publicLink(i.id);
  await coupon("EXPIRED", { expiry: "2020-01-01" });
  await coupon("ARCHIVED", { active: 0 });
  for (const code of ["EXPIRED", "ARCHIVED", "unknown"]) {
    assert.equal((await guest(p, "quote", code)).status, 400);
    assert.equal((await guest(p, "start", code)).status, 400);
  }
  assert.equal(
    (
      await app.send("/api/invoices", {
        customer_id: customer,
        lines: [{ qty: 1.001, description: "Invalid hours", unit_cents: 100 }],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await app.send("/api/checkout/coupons", {
        code: "TOOMUCH",
        type: "percent",
        value: 10001,
        max_uses: 0,
        active: 1,
        expiry: "",
      })
    ).status,
    400,
  );
});
test("legacy company exports retain contacts and structured addresses across replay", async () => {
  const row = {
    legacy: "J-44",
    name: "Maple Fixture",
    company: "Maple Fixture",
    first: "Terry",
    last: "Miles",
    billing_email: "ap@example.test",
    billing_street: "PO Box 44",
    address: "72 Grove St",
    city: "Hudson",
    state: "MA",
    zip: "01749",
    invoice: "100.00",
    reference: "J-44-1",
  };
  assert.equal((await save("imports/customers", { rows: [row] })).imported, 1);
  assert.equal((await save("imports/customers", { rows: [row] })).skipped, 1);
  const c = (await get("customers")).customers.find((c) => c.legacy_id === "J-44");
  assert.equal(c.profile.company, row.company);
  assert.equal(c.profile.first_name, row.first);
  assert.equal(c.profile.billing_email, row.billing_email);
  assert.equal(c.address, row.address);
  assert.equal(c.profile.city, row.city);
  const i = (await get("customers/" + c.id)).invoices[0];
  assert.match(i.details.address, /PO Box 44/);
  assert.equal(i.amount_cents, 10000);
});
test("offline checkout issues a shareable request and the in-app processor stores only encrypted merchant credentials", async () => {
  const offline = await workspace({ configured: false });
  try {
    const id = (await data(await offline.send("/api/customers", { name: "Another fixture" })))
      .customer.id;
    const i = await data(
      await offline.send("/api/invoices", {
        customer_id: id,
        description: "Service",
        amount_cents: 6500,
      }),
    );
    const { url } = await data(
      await offline.send("/api/checkout/links", { kind: "invoice", id: i.id }),
    );
    const path = "/api/public/checkout/" + new URL(url).hash.slice(5);
    assert.equal((await data(await offline.fetch(path, {}, false))).can_pay, false);
    const credentials = {
      key: "sk_test_" + "fixture".repeat(4),
      webhook: "whsec_" + "inmemory".repeat(4),
    };
    await data(await offline.send("/api/checkout/processor", credentials));
    const admin = await data(await offline.fetch("/api/checkout"));
    assert.equal(admin.processor.mode, "test");
    assert.equal(admin.processor.ready, true);
    const stored = await offline.db.prepare("SELECT * FROM payme_processor").first();
    for (const v of Object.values(credentials)) {
      assert.ok(!JSON.stringify(stored).includes(v));
      assert.ok(!JSON.stringify(admin).includes(v));
    }
    assert.equal((await data(await offline.fetch(path, {}, false))).can_pay, true);
    await data(await offline.send(path + "/start", {}));
  } finally {
    await offline.dispose();
  }
});
