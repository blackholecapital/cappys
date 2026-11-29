import assert from "node:assert/strict";
import { dashboard } from "../worker/src/dashboard.ts";
import { after, before, test } from "node:test";
import {
  workspace,
  shopPhone,
  callerPhone,
  fixtureOwners,
  fixturePassword,
} from "./helpers/workspace.mjs";

let app, id, invoice, bill;
before(async () => {
  app = await workspace();
});
after(async () => {
  await app?.dispose();
});
async function ok(r) {
  const body = await r.json();
  assert.ok(r.ok, JSON.stringify(body));
  return body;
}
test("only a provisioned signed-in owner sees business records", async () => {
  assert.equal((await app.fetch("/api/customers", {}, false)).status, 401);
  assert.deepEqual(await ok(await app.fetch("/api/session", {}, false)), {
    owner: null,
  });
  assert.deepEqual(await ok(await app.fetch("/api/session")), {
    owner: { email: fixtureOwners[0] },
  });
  assert.equal((await app.login("unlisted@example.test", fixturePassword)).status, 401);
  assert.equal((await app.login(fixtureOwners[0], "incorrect")).status, 401);
  assert.equal(
    (
      await app.fetch(
        "/api/session/signup",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        },
        false,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await app.fetch("/api/customers", {
        method: "POST",
        headers: { origin: "https://unrelated.example" },
        body: "{}",
      })
    ).status,
    403,
  );
  assert.equal((await app.fetch("/api/health", {}, false)).status, 200);
  assert.deepEqual((await ok(await app.fetch("/api/customers"))).customers, []);
});
test("customer edits, typed estimate approval, and one-off cash payments persist", async () => {
  id = (
    await ok(
      await app.send("/api/customers", {
        name: "Workshop fixture",
        phone: callerPhone,
        email: "office@example.test",
      }),
    )
  ).customer.id;
  await ok(
    await app.send(
      "/api/customers/" + id,
      {
        name: "Fixture shop",
        phone: callerPhone,
        email: "office@example.test",
        notes: "Side entrance",
      },
      "PATCH",
    ),
  );
  const e = (
    await ok(
      await app.send("/api/estimates/draft", {
        customer_id: id,
        transcript: "Replace fixture. Total $42.35.",
      }),
    )
  ).estimate;
  assert.equal(e.total_cents, 4235);
  await ok(
    await app.send("/api/estimates/" + e.id + "/approve", {
      send_email: false,
    }),
  );
  const payload = {
    id: crypto.randomUUID(),
    description: "Electrical work",
    amount_cents: 12345,
    customer_id: id,
  };
  const i = await ok(await app.send("/api/invoices", payload));
  await ok(await app.send("/api/invoices", payload));
  await ok(await app.send("/api/invoices/" + i.id + "/payment", { method: "check" }));
  assert.equal(
    (await app.send("/api/invoices/" + i.id + "/payment", { method: "cash" })).status,
    409,
  );
  const h = await ok(await app.fetch("/api/customers/" + id));
  assert.equal(h.customer.notes, "Side entrance");
  assert.equal(h.invoices.length, 1);
  assert.equal(h.estimates[0].status, "approved");
  const m = (await ok(await app.fetch("/api/dashboard"))).metrics;
  assert.equal(m.paid_month_cents, 12345);
  assert.equal(m.paid_today_cents, 12345);
  assert.equal(m.paid_invoices, 1);
  assert.equal(m.invoice_count, 1);
  assert.equal(m.receivable_cents, 0);
});
test("legacy export replay preserves links, rejects a conflicting invoice, and never starts collection", async () => {
  const rows = [
    {
      legacy: "A01",
      name: "Legacy shop",
      email: "legacy@example.test",
      reference: "OLD-2",
      invoice: "$1,223.45",
      due: "12/15/2026",
      recurring: "35.55",
      interval: "month",
      next: "12/20/2026",
    },
    { name: "", invoice: "20" },
  ];
  const res = await ok(await app.send("/api/imports/customers", { rows }));
  assert.equal(res.imported, 1);
  assert.equal(res.rejected, 1);
  assert.equal((await ok(await app.send("/api/imports/customers", { rows }))).skipped, 1);
  assert.equal(
    (
      await ok(
        await app.send("/api/imports/customers", {
          rows: [{ ...rows[0], invoice: "4" }],
        }),
      )
    ).rejected,
    1,
  );
  const bills = (await ok(await app.fetch("/api/billing"))).billing;
  assert.equal(bills.length, 1);
  assert.equal(bills[0].amount_cents, 3555);
  assert.equal(bills[0].status, "pending");
  assert.equal(app.requests.length, 0);
});
test("signed Twilio intake links SMS, a call and an appointment to the existing customer", async () => {
  await ok(
    await app.send("/api/settings", {
      receptionist: {
        phone: shopPhone,
        enabled: true,
        sms: true,
        appointments: true,
      },
    }),
  );
  const s = {
      MessageSid: "SM" + "a".repeat(32),
      Body: "Can I book a visit on Friday?",
    },
    c = { CallSid: "CA" + "a".repeat(32) };
  assert.equal((await app.twilio("/twilio/sms", s, false)).status, 403);
  assert.equal((await app.twilio("/twilio/sms", { ...s, To: "+15550100999" })).status, 403);
  assert.match(await (await app.twilio("/twilio/sms", s)).text(), /appointment request/);
  assert.doesNotMatch(await (await app.twilio("/twilio/sms", s)).text(), /<Message>/);
  assert.match(await (await app.twilio("/twilio/voice", c)).text(), /<Gather/);
  assert.match(
    await (
      await app.twilio("/twilio/voice/message", {
        ...c,
        SpeechResult: "Please call me back",
      })
    ).text(),
    /<Say>/,
  );
  let h = await ok(await app.fetch("/api/customers/" + id));
  assert.equal(h.reception.length, 2);
  const when = new Date(Date.now() + 86400000).toISOString();
  await ok(
    await app.send(
      "/api/reception/" + s.MessageSid,
      { status: "booked", starts_at: when },
      "PATCH",
    ),
  );
  assert.equal(
    (
      await app.send("/api/reception", {
        customer_id: id,
        message: "Another booking",
        status: "booked",
        starts_at: when,
      })
    ).status,
    409,
  );
  await ok(await app.send("/api/reception/" + c.CallSid, { status: "done" }, "PATCH"));
  h = await ok(await app.fetch("/api/customers/" + id));
  assert.ok(h.reception.some((x) => x.status === "booked" && x.starts_at === when));
  assert.ok(h.reception.some((x) => x.status === "done" && x.message === "Please call me back"));
  const settings = await ok(await app.fetch("/api/settings"));
  assert.ok(settings.connections.last_sms);
  assert.ok(settings.connections.last_call);
});
test("one-time checkout retries reuse the session and only a signed paid event settles the invoice", async () => {
  invoice = (
    await ok(
      await app.send("/api/invoices", {
        customer_id: id,
        description: "Service",
        amount_cents: 9876,
      }),
    )
  ).id;
  const checkout = () => app.send("/api/invoices/" + invoice + "/checkout", {});
  const first = await ok(await checkout()),
    again = await ok(await checkout());
  assert.equal(first.url, again.url);
  assert.equal(
    (
      await app.send("/api/invoices/" + invoice + "/payment", {
        method: "cash",
      })
    ).status,
    409,
  );
  const s = [...app.sessions.values()].find((s) => s.metadata.entity_id === invoice);
  Object.assign(s, { payment_status: "paid", status: "complete" });
  assert.equal((await app.stripeEvent("checkout.session.completed", s, false)).status, 400);
  await ok(await app.stripeEvent("checkout.session.completed", s));
  await ok(await app.stripeEvent("checkout.session.completed", s));
  assert.equal((await ok(await app.fetch("/api/dashboard"))).metrics.paid_month_cents, 22221);
});
test("subscription authorization, collection changes and repeated Stripe receipts use the same local schedule", async () => {
  bill = (
    await ok(
      await app.send("/api/billing", {
        customer_id: id,
        amount_cents: 6000,
        interval: "monthly",
      }),
    )
  ).billing_id;
  assert.equal((await app.send("/api/billing/" + bill, { status: "active" }, "PATCH")).status, 409);
  await ok(await app.send("/api/billing/" + bill + "/activate", {}));
  assert.equal(
    (
      await app.send("/api/billing", {
        customer_id: id,
        amount_cents: 5,
        interval: "monthly",
      })
    ).status,
    409,
  );
  const s = [...app.sessions.values()].find((x) => x.metadata.entity_id === bill);
  const sub = {
    id: "sub_fixture",
    metadata: s.metadata,
    status: "active",
    items: {
      data: [{ current_period_end: Math.floor(Date.now() / 1000) + 864000 }],
    },
  };
  app.subscriptions.set(sub.id, sub);
  Object.assign(s, {
    status: "complete",
    payment_status: "paid",
    subscription: sub.id,
  });
  await ok(await app.stripeEvent("checkout.session.completed", s));
  await ok(await app.send("/api/billing/" + bill, { status: "paused" }, "PATCH"));
  await ok(await app.send("/api/billing/" + bill, { status: "active" }, "PATCH"));
  const receipt = {
    id: "in_fixture",
    currency: "usd",
    amount_paid: 6000,
    parent: { subscription_details: { metadata: s.metadata } },
    status_transitions: { paid_at: Math.floor(Date.now() / 1000) },
  };
  await ok(await app.stripeEvent("invoice.paid", receipt));
  await ok(await app.stripeEvent("invoice.paid", receipt));
  assert.equal((await ok(await app.fetch("/api/dashboard"))).metrics.paid_month_cents, 28221);
});
test("partial legacy balances charge only the remainder and historical credits stay out of this month's receipts", async () => {
  const row = {
    legacy: "B20",
    name: "Partial balance fixture",
    invoice: "200.00",
    balance: "75.25",
    status: "partially paid",
    reference: "OLD-B20",
  };
  assert.equal((await ok(await app.send("/api/imports/customers", { rows: [row] }))).imported, 1);
  const i = (await ok(await app.fetch("/api/invoices"))).invoices.find(
    (i) => i.reference === row.reference,
  );
  assert.equal(i.opening_credit_cents, 12475);
  await ok(await app.send("/api/invoices/" + i.id + "/checkout", {}));
  const s = [...app.sessions.values()].find((s) => s.metadata.entity_id === i.id);
  assert.equal(s.amount_total, 7525);
  await ok(await app.send("/api/invoices/" + i.id + "/close-checkout", {}));
  await ok(await app.send("/api/invoices/" + i.id + "/payment", { method: "cash" }));
  assert.equal((await ok(await app.fetch("/api/dashboard"))).metrics.paid_month_cents, 35746);
});
test("legacy text imports handle a BOM, old line endings, quoted separators and field mapping", async () => {
  const content =
    '\uFEFFClient name;Email address;Invoice #;Invoice total;Balance;Customer notes\r"Jones; Electric";jones@example.test;J-13;50.50;20.50;"Office ""B"""\r';
  const r = await ok(
    await app.fetch("/api/imports/customers", {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: content,
    }),
  );
  assert.equal(r.imported, 1);
  const i = (await ok(await app.fetch("/api/invoices"))).invoices.find(
    (x) => x.reference === "J-13",
  );
  assert.equal(i.amount_cents - i.opening_credit_cents, 2050);
  const h = await ok(await app.fetch("/api/customers/" + i.customer_id));
  assert.equal(h.customer.notes, 'Office "B"');
  const malformed = await app.fetch("/api/imports/customers", {
    method: "POST",
    body: 'Name,Email\n"broken',
  });
  assert.equal(malformed.status, 400);
});
test("legacy pending provider authorizations cannot silently start another subscription", async () => {
  const c = (
    await ok(
      await app.send("/api/customers", {
        name: "Legacy pending",
        email: "old@example.test",
        amount_cents: 1700,
      }),
    )
  ).customer;
  const { id } = await app.db
    .prepare("SELECT id FROM recurring_billing WHERE customer_id=?")
    .bind(c.id)
    .first();
  await app.db
    .prepare("UPDATE recurring_billing SET status='setup_pending' WHERE id=?")
    .bind(id)
    .run();
  assert.equal((await app.send("/api/billing/" + id + "/activate", {})).status, 409);
});
test("disabled reception and opt-out messages produce no automatic reply or CRM side effect", async () => {
  const before = await app.db.prepare("SELECT count(*) n FROM reception").first();
  const opts = { MessageSid: "SM" + "c".repeat(32), Body: "STOP" };
  assert.doesNotMatch(await (await app.twilio("/twilio/sms", opts)).text(), /<Message>/);
  await ok(
    await app.send("/api/settings", {
      receptionist: { enabled: false, sms: false },
    }),
  );
  assert.match(
    await (await app.twilio("/twilio/voice", { CallSid: "CA" + "d".repeat(32) })).text(),
    /<Reject\/>/,
  );
  assert.doesNotMatch(
    await (await app.twilio("/twilio/sms", { ...opts, Body: "Hello" })).text(),
    /<Message>/,
  );
  const after = await app.db.prepare("SELECT count(*) n FROM reception").first();
  assert.equal(before.n, after.n);
});

test("estimate email requires an explicit choice and retains the approved recipient across retries", async () => {
  const c = (
    await ok(
      await app.send("/api/customers", {
        name: "Estimate fixture",
        email: "approval@example.test",
      }),
    )
  ).customer;
  const e = (
    await ok(
      await app.send("/api/estimates/draft", {
        customer_id: c.id,
        transcript: "Repair fixture. Total $80.",
      }),
    )
  ).estimate;
  assert.equal((await app.send("/api/estimates/" + e.id + "/approve", {})).status, 400);
  assert.equal((await app.send("/api/estimates/" + e.id + "/deliver", {})).status, 409);
  assert.ok(
    (
      await ok(
        await app.send("/api/estimates/" + e.id + "/approve", {
          send_email: true,
        }),
      )
    ).queued_email,
  );
  await ok(
    await app.send(
      "/api/customers/" + c.id,
      { name: "Estimate fixture", email: "changed@example.test" },
      "PATCH",
    ),
  );
  const mail = await app.db
    .prepare("SELECT recipient,state FROM estimate_email WHERE estimate_id=?")
    .bind(e.id)
    .first();
  assert.equal(mail.recipient, "approval@example.test");
  assert.equal(mail.state, "queued");
  assert.ok((await ok(await app.send("/api/estimates/" + e.id + "/deliver", {}))).queued_email);
});

test("each owner can rotate their password and sign out independently", async () => {
  const email = fixtureOwners[1];
  const cookieOf = (r) => r.headers.get("set-cookie").split(";")[0];
  const call = (path, cookie, body) =>
    app.fetch(
      path,
      {
        headers: { cookie, "content-type": "application/json" },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      },
      false,
    );
  const one = await app.login(email.toUpperCase(), fixturePassword),
    two = await app.login(email, fixturePassword);
  assert.match(one.headers.get("set-cookie"), /; HttpOnly; Secure; SameSite=Lax/);
  const old = cookieOf(one);
  assert.equal((await call("/api/customers", old)).status, 200);
  assert.equal(
    (
      await call("/api/session/password", old, {
        password: fixturePassword,
        new_password: "short",
      })
    ).status,
    400,
  );
  const rotated = await call("/api/session/password", old, {
    password: fixturePassword,
    new_password: "newone",
  });
  assert.ok(rotated.ok);
  assert.equal((await call("/api/customers", cookieOf(two))).status, 401);
  assert.equal((await call("/api/customers", old)).status, 401);
  assert.equal((await app.login(email, fixturePassword)).status, 401);
  const current = cookieOf(rotated);
  assert.equal((await call("/api/customers", current)).status, 200);
  await ok(await call("/api/session/logout", current, {}));
  assert.equal((await call("/api/customers", current)).status, 401);
  assert.equal((await app.fetch("/api/customers")).status, 200);
  const signed = await app.login(email, "newone");
  await app.db.prepare("UPDATE owner_sessions SET expires=0 WHERE slot=2").run();
  assert.equal((await call("/api/settings", cookieOf(signed))).status, 401);
  await assert.rejects(
    app.db
      .prepare(
        "INSERT INTO owners SELECT 3,'owner-c@example.test',salt,verifier FROM owners WHERE slot=1",
      )
      .run(),
  );
});
test("sign-in attempts are limited for an address even across concurrent requests", async () => {
  const attempts = await Promise.all(
    Array.from({ length: 12 }, () => app.login("another@example.test", "invalid")),
  );
  assert.equal(attempts.filter((v) => v.status === 401).length, 10);
  assert.equal(attempts.filter((v) => v.status === 429).length, 2);
});

test("daily cash uses Eastern midnight across the fall time change and retains date-only legacy receipts", async () => {
  const day = "2020-11-01";
  const samples = [
    ["2020-11-01 03:59:59", 100],
    ["2020-11-01 04:00:00", 200],
    ["2020-11-02T04:59:59Z", 300],
    ["2020-11-02T05:00:00Z", 400],
    [day, 500],
  ];
  for (const [stamp, amount] of samples) {
    const key = crypto.randomUUID();
    await app.db
      .prepare(
        "INSERT INTO invoices(id,customer_id,reference,description,amount_cents,status,paid_at) VALUES (?,?,?,'Fixture',?,'paid',?)",
      )
      .bind(key, id, key, amount, stamp)
      .run();
  }
  const result = await dashboard({ DB: app.db }, new Date(day + "T12:00:00Z"));
  const m = (await result.json()).metrics;
  assert.equal(m.paid_today_cents, 1000);
  assert.equal(m.paid_month_cents, 1000);
});
