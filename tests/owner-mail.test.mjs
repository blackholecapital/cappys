import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { handleQueue } from "../worker/src/jobs.ts";
import { fixtureOwners, fixturePassword, workspace } from "./helpers/workspace.mjs";

let app, env;
before(async () => {
  app = await workspace();
  env = {
    DB: app.db,
    ALLOWED_ORIGIN: "https://shop.example.test",
    RESEND_API_KEY: { get: async () => "mail-fixture" },
  };
});
after(async () => app?.dispose());

function captureMail(t, respond) {
  const original = globalThis.fetch;
  const calls = [];
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (url !== "https://api.resend.com/emails") return original(url, init);
    calls.push({ key: init.headers["idempotency-key"], ...JSON.parse(init.body) });
    return respond();
  });
  return calls;
}

async function consume(body) {
  const result = [];
  await handleQueue({ messages: [{
    body,
    ack: () => result.push("ack"),
    retry: () => result.push("retry"),
  }] }, env);
  assert.equal(result.length, 1);
  return result[0];
}

async function receipt(slot) {
  const row = await app.db.prepare("SELECT value_json FROM settings WHERE key=?")
    .bind("owner_welcome_" + slot).first();
  return row && JSON.parse(row.value_json);
}

test("a queue retry sends the same introduction only to the registered owner and keeps the provider receipt", async (t) => {
  const job = { type: "owner.welcome", owner_slot: 1, to: "other@example.test" };
  let available = false;
  const calls = captureMail(t, () => available
    ? Response.json({ id: "accepted-fixture" })
    : new Response(null, { status: 503 }));
  assert.equal(await consume(job), "retry");
  assert.equal((await receipt(1)).state, "pending");
  available = true;
  assert.equal(await consume(job), "ack");
  assert.equal(await consume(job), "ack");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0].to, [fixtureOwners[0]]);
  assert.ok(calls[0].text.includes(env.ALLOWED_ORIGIN + "/"));
  assert.ok(!calls[0].text.includes(fixturePassword));
  assert.equal((await receipt(1)).detail, "accepted-fixture");
  assert.equal((await receipt(1)).state, "accepted");
});

test("an old uncertain send is held for review and an unknown owner cannot receive mail", async (t) => {
  const calls = captureMail(t, () => { throw new Error("Unexpected mail"); });
  await app.db.prepare(
    "INSERT OR REPLACE INTO settings(key,value_json) VALUES('owner_welcome_2',json_object('state','pending','recipient',?,'started',0))",
  ).bind(fixtureOwners[1]).run();
  assert.equal(await consume({ type: "owner.welcome", owner_slot: 2 }), "ack");
  assert.equal((await receipt(2)).state, "needs_review");
  assert.equal(await consume({ type: "owner.welcome", owner_slot: 3 }), "retry");
  assert.equal(calls.length, 0);
});

test("an approved estimate still goes once to its approved customer", async (t) => {
  const { customer } = await (await app.send("/api/customers", {
    name: "Lighting Supply", email: "accounts@example.test",
  })).json();
  const { estimate } = await (await app.send("/api/estimates/draft", {
    customer_id: customer.id, transcript: "Replace a fixture. Total $80.",
  })).json();
  await app.send("/api/estimates/" + estimate.id + "/approve", { send_email: true });
  const calls = captureMail(t, () => Response.json({ id: "estimate-fixture" }));
  const job = { type: "estimate.approved", estimate_id: estimate.id };
  assert.equal(await consume(job), "ack");
  assert.equal(await consume(job), "ack");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].to, ["accounts@example.test"]);
  assert.equal(calls[0].key, "cappys-estimate-" + estimate.id);
  assert.match(calls[0].text, /\$80\.00/);
});

test("a definite sender rejection can be retried once after a sender change", async (t) => {
  await app.db.prepare(
    "INSERT OR REPLACE INTO settings(key,value_json) VALUES('owner_welcome_2',json_object('state','rejected','recipient',?,'detail','403 validation_error'))",
  ).bind(fixtureOwners[1]).run();
  let denied = true;
  const calls = captureMail(t, () => denied
    ? Response.json({ name: "validation_error" }, { status: 403 })
    : Response.json({ id: "second-attempt" }));
  const job = { type: "owner.welcome", owner_slot: 2 };
  assert.equal(await consume(job), "ack");
  assert.equal((await receipt(2)).state, "rejected");
  assert.equal(await consume(job), "ack");
  assert.equal(calls.length, 1);
  await app.db.prepare("UPDATE settings SET value_json=json_set(value_json,'$.sender','previous sender') WHERE key='owner_welcome_2'").run();
  denied = false;
  assert.equal(await consume(job), "ack");
  assert.equal(await consume(job), "ack");
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].key, calls[1].key);
  assert.match(calls[1].from, /@mail\.xyz-labs\.xyz>/);
  assert.deepEqual(calls[1].to, [fixtureOwners[1]]);
  assert.equal((await receipt(2)).state, "accepted");
});
