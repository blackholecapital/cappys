import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const origin = "https://shop.example.test",
  issuer = "https://shop-test.cloudflareaccess.com",
  audience = "cappys-fixture";
const auth = "synthetic-twilio-secret",
  account = "AC" + "1".repeat(32),
  signing = "whsec_fixture";
export const shopPhone = "+15550100123",
  callerPhone = "+15550100234";
export async function workspace({ configured = true } = {}) {
  const { publicKey, privateKey } = await generateKeyPair("RS256"),
    jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256" };
  const token = (aud = audience) =>
    new SignJWT({ email: "owner@example.test" })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setSubject("shop-owner")
      .setIssuer(issuer)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(privateKey);
  const ownerToken = await token();
  const bundle = await build({
    stdin: {
      contents: `import worker from './worker/src/index.ts'; export default {fetch(req,env,ctx){return worker.fetch(req,{...env,ANALYTICS:{writeDataPoint(){}},JOBS:{send:async()=>{}},TWILIO_ACCOUNT_SID:{get:async()=>'${account}'},TWILIO_AUTH_TOKEN:{get:async()=>'${auth}'}},ctx);}}`,
      resolveDir: root,
    },
    bundle: true,
    format: "esm",
    target: "es2022",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    external: ["node:*"],
    write: false,
  });
  const requests = [],
    sessions = new Map(),
    subscriptions = new Map();
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-26",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: ["DB"],
      r2Buckets: ["MEDIA"],
      bindings: {
        TENANT_ID: "cappys-electrical",
        ALLOWED_ORIGIN: origin,
        ACCESS_ISSUER: issuer,
        ACCESS_AUD: audience,
        EILA_RUNTIME_URL: "",
        ...(configured
          ? { CAPPYS_STRIPE_SECRET_KEY: "sk_test_fixture", CAPPYS_STRIPE_WEBHOOK_SECRET: signing }
          : {}),
      },
      outboundService: async (req) => {
        const u = new URL(req.url),
          body = await req.text(),
          params = new URLSearchParams(body);
        if (u.href === issuer + "/cdn-cgi/access/certs") return Response.json({ keys: [jwk] });
        if (u.origin !== "https://api.stripe.com")
          return new Response("Unconfigured fixture service", { status: 503 });
        requests.push([req.method, u.pathname]);
        if (u.pathname === "/v1/checkout/sessions" && req.method === "POST") {
          const attempt = params.get("metadata[attempt]");
          const id = "cs_" + attempt,
            s = {
              id,
              url: "https://checkout.stripe.com/c/pay/" + id,
              status: "open",
              expires_at: Math.floor(Date.now() / 1000) + 2000,
              mode: params.get("mode"),
              currency: "usd",
              amount_total: Number(params.get("line_items[0][price_data][unit_amount]")),
              metadata: {
                tenant: params.get("metadata[tenant]"),
                kind: params.get("metadata[kind]"),
                entity_id: params.get("metadata[entity_id]"),
                attempt,
              },
            };
          sessions.set(id, s);
          return Response.json(s);
        }
        if (u.pathname.startsWith("/v1/checkout/sessions/")) {
          const [, , , , id, action] = u.pathname.split("/"),
            s = sessions.get(id);
          if (s && action === "expire") s.status = "expired";
          return Response.json(s || {}, { status: s ? 200 : 404 });
        }
        if (u.pathname.startsWith("/v1/subscriptions/")) {
          const s = subscriptions.get(u.pathname.split("/").pop());
          if (s && req.method === "POST")
            s.pause_collection = params.has("pause_collection[behavior]")
              ? { behavior: "void" }
              : null;
          return Response.json(s || {}, { status: s ? 200 : 404 });
        }
        return new Response("fixture route not found", { status: 404 });
      },
    }),
  );
  const db = await mf.getD1Database("DB");
  for (const name of (await readdir(resolve(root, "worker/migrations"))).sort()) {
    const sql = await readFile(resolve(root, "worker/migrations", name), "utf8");
    // Execute complete, potentially multiline statements (including trigger bodies).
    const statements = sql
      .replace(/^--.*$/gm, "")
      .split(/;\s*(?=(?:CREATE|ALTER|UPDATE|INSERT|PRAGMA|$))/i)
      .map((v) => v.trim())
      .filter(Boolean);
    for (const stmt of statements) await db.prepare(stmt).run();
  }
  function fetch(path, init = {}, signed = true) {
    const headers = new Headers(init.headers);
    if (signed) headers.set("Cf-Access-Jwt-Assertion", ownerToken);
    return mf.dispatchFetch(origin + path, { ...init, headers });
  }
  const send = (path, data, method = "POST") =>
    fetch(path, {
      method,
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(data),
    });
  function twilio(path, params, valid = true) {
    const fields = { AccountSid: account, From: callerPhone, To: shopPhone, ...params };
    const signed =
      origin +
      path +
      Object.keys(fields)
        .sort()
        .map((k) => k + fields[k])
        .join("");
    const signature = createHmac("sha1", valid ? auth : "invalid")
      .update(signed)
      .digest("base64");
    return fetch(
      path,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-twilio-signature": signature,
        },
        body: new URLSearchParams(fields).toString(),
      },
      false,
    );
  }
  function stripeEvent(type, object, valid = true) {
    const created = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: "evt_" + crypto.randomUUID(),
      type,
      created,
      data: { object },
    });
    const sig = createHmac("sha256", valid ? signing : "bad")
      .update(created + "." + body)
      .digest("hex");
    return fetch(
      "/payments/stripe",
      { method: "POST", headers: { "stripe-signature": "t=" + created + ",v1=" + sig }, body },
      false,
    );
  }
  return {
    db,
    fetch,
    send,
    twilio,
    token,
    stripeEvent,
    requests,
    sessions,
    subscriptions,
    dispose: () => mf.dispose(),
  };
}
