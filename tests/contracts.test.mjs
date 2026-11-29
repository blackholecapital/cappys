import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("estimate delivery remains behind explicit approval", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  assert.match(source, /status = 'approved'/);
  assert.match(source, /estimate\.approved/);
  assert.doesNotMatch(source, /createDraft[\s\S]{0,500}RESEND_API_KEY/);
});

test("centralized secrets are bound by name and never committed", async () => {
  const packageJson = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
  const deploy = packageJson.scripts["deploy:api"];
  assert.match(deploy, /default_secrets_store/);
  assert.match(deploy, /XYZ_DEMO_DEEPGRAM_API_KEY/);
  const config = await readFile(new URL("worker/wrangler.toml", root), "utf8");
  assert.doesNotMatch(config, /secrets_store_secrets/);
  assert.doesNotMatch(config, /XYZ_DEMO_[A-Z_]+\s*=/);
});

test("D1 is authoritative for core business records", async () => {
  const migration = await readFile(new URL("worker/migrations/0001_cappys_core.sql", root), "utf8");
  for (const table of ["customers", "estimates", "recurring_billing", "call_records", "audit_events"]) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  }
});

test("CSV import creates only pending recurring schedules", async () => {
  const source = await readFile(new URL("worker/src/imports.ts", root), "utf8");
  assert.match(source, /INSERT INTO recurring_billing/);
  assert.match(source, /'pending'/);
  assert.doesNotMatch(source, /startCheckout/);
});

test("voice estimates stay attached to the selected customer", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  assert.match(source, /form\.get\("customer_id"\)/);
  assert.match(source, /INSERT INTO estimates \(id, customer_id, transcript/);
});

test("assistant setup persists and intake uses stored channel settings", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  assert.match(source, /INSERT INTO settings/);
  assert.match(source, /avatar_url: settings\.assistant\.has_avatar/);
  assert.match(source, /inbound\(request, env, \(\) => loadSettings\(env\)\)/);
});

test("avatar images use an R2 binding with strict upload limits", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  const config = await readFile(new URL("worker/wrangler.toml", root), "utf8");
  assert.match(config, /binding = "MEDIA"/);
  assert.match(source, /env\.MEDIA\.put\("assistant\/avatar"/);
  assert.match(source, /5_000_000/);
  assert.match(source, /image\/webp/);
});

test("estimate review supports edits and checks the email before queueing", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  assert.match(source, /async function updateEstimate/);
  assert.match(source, /Add a customer email before sending this estimate/);
  assert.match(source, /WHERE id = \? AND status = 'draft'/);
});

test("recurring setup is separate from saving schedules", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  assert.match(source, /billingActivation/);
  assert.match(source, /startCheckout\(env,\s*billingActivation\[1\],\s*"recurring"\)/);
  const save = source.slice(source.indexOf("async function saveBilling"), source.indexOf("async function updateBilling"));
  assert.match(save, /'pending'/);
  assert.doesNotMatch(save, /startCheckout/);
});

test("manual customers with a monthly amount get a billing schedule", async () => {
  const source = await readFile(new URL("worker/src/index.ts", root), "utf8");
  assert.match(source, /if \(amountCents > 0\)\s+statements\.push/);
  assert.match(source, /await env\.DB\.batch\(statements\)/);
});

test("one Worker serves the dashboard and API on the Cappy's domain", async () => {
  const config = await readFile(new URL("worker/wrangler.toml", root), "utf8");
  assert.match(config, /\[assets\]/);
  assert.match(config, /directory = "\.\.\/web\/dist"/);
  assert.match(config, /run_worker_first = \["\/api\/\*", "\/twilio\/\*", "\/payments\/\*"\]/);
  assert.match(config, /pattern = "cappys\.blackholecapital\.xyz"/);
  assert.match(config, /custom_domain = true/);
});

test("Black Hole bootstrap provisions resources without committing a D1 ID", async () => {
  const config = await readFile(new URL("worker/wrangler.toml", root), "utf8");
  const bootstrap = await readFile(new URL("scripts/bootstrap-blackhole.sh", root), "utf8");
  assert.match(config, /database_id = "00000000-0000-0000-0000-000000000000"/);
  assert.match(bootstrap, /wrangler d1 create cappys-db/);
  assert.match(bootstrap, /wrangler r2 bucket create cappys-media/);
  assert.match(bootstrap, /wrangler queues create cappys-jobs/);
  assert.match(bootstrap, /prepare-deploy-config\.mjs/);
  assert.match(bootstrap, /npm run deploy:api/);
  assert.doesNotMatch(bootstrap, /XYZ_DEMO_[A-Z_]+\s*=/);
});
