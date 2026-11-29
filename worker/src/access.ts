import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { newSalt, passwordHash } from "../../shared/password";
import { error, json, readJson } from "./http";

const cookieName = "__Host-cappys_session";
const lifetime = 14 * 24 * 3600;
const now = () => Math.floor(Date.now() / 1000);
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const cookie = (token: string, age: number) =>
  cookieName + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + age;

type Owner = { slot: number; email: string; salt: string; verifier: string };
function sessionDigest(request: Request) {
  const value = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)__Host-cappys_session=([a-f0-9]{64})(?:\s*;|$)/);
  return value ? digest(value[1]) : null;
}
export async function sessionOwner(request: Request, env: Env) {
  const key = sessionDigest(request);
  if (!key) return null;
  return env.DB.prepare(
    `SELECT o.slot,o.email FROM owner_sessions s JOIN owners o ON o.slot=s.slot
    WHERE s.digest=? AND s.expires>? AND s.password_salt=o.salt`,
  )
    .bind(key, now())
    .first<Pick<Owner, "slot" | "email">>();
}

// Reserve attempts before doing expensive work, including simultaneous submissions.
async function reserveAttempt(env: Env, request: Request, identity: string) {
  const time = now();
  const window = 15 * 60;
  const limit = (key: string, maximum: number) =>
    env.DB.prepare(
      `INSERT INTO sign_in_limits(key,attempts,until) VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN until<=? THEN 1 ELSE attempts+1 END,
      until=CASE WHEN until<=? THEN excluded.until ELSE until END WHERE until<=? OR attempts<?`,
    ).bind(key, time + window, time, time, time, maximum);
  const ip = request.headers.get("cf-connecting-ip") || "local";
  const [, first, second] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sign_in_limits WHERE until<=?").bind(time),
    limit("ip:" + digest(ip), 30),
    limit("email:" + digest(identity), 10),
  ]);
  return first.meta.changes === 1 && second.meta.changes === 1;
}
const slowdown = () =>
  json({ error: "Too many attempts. Try again in 15 minutes." }, 429, {
    "Retry-After": "900",
  });

export async function sessionRoute(request: Request, path: string, env: Env): Promise<Response> {
  if (request.method === "GET" && path === "/api/session") {
    const owner = await sessionOwner(request, env);
    return json({ owner: owner ? { email: owner.email } : null });
  }
  if (request.method !== "POST") return error("Not found", 404);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return error("Use the shop sign-in form.", 415);
  if (path === "/api/session/logout") {
    const key = sessionDigest(request);
    if (key) await env.DB.prepare("DELETE FROM owner_sessions WHERE digest=?").bind(key).run();
    return json({ owner: null }, 200, { "Set-Cookie": cookie("", 0) });
  }
  if (path !== "/api/session/login" && path !== "/api/session/password")
    return error("Not found", 404);
  const body = await readJson<{
    email?: unknown;
    password?: unknown;
    new_password?: unknown;
  }>(request, 2048);
  const change = path === "/api/session/password";
  const current = change ? await sessionOwner(request, env) : null;
  if (change && !current) return error("Sign in to continue.", 401);
  const email =
    current?.email ?? (typeof body.email === "string" ? body.email.trim().toLowerCase() : "");
  if (
    !email ||
    email.length > 254 ||
    typeof body.password !== "string" ||
    !body.password ||
    body.password.length > 256
  )
    return error("Enter your email and password.", 400);
  if (
    change &&
    (typeof body.new_password !== "string" ||
      body.new_password.length < 6 ||
      body.new_password.length > 256)
  )
    return error("Choose a password between 6 and 256 characters.", 400);
  if (!(await reserveAttempt(env, request, email))) return slowdown();
  const owner = await env.DB.prepare("SELECT slot,email,salt,verifier FROM owners WHERE email=?")
    .bind(email)
    .first<Owner>();
  const candidate = await passwordHash(body.password, owner?.salt ?? "0".repeat(32));
  const matches = timingSafeEqual(candidate, Buffer.from(owner?.verifier ?? "0".repeat(64), "hex"));
  if (!owner || !matches)
    return error(
      change ? "The current password is incorrect." : "The email or password is incorrect.",
      change ? 400 : 401,
    );
  const token = randomBytes(32).toString("hex");
  const expectedSalt = change ? newSalt() : owner.salt;
  const statements: D1PreparedStatement[] = [];
  if (change) {
    const newKey = await passwordHash(body.new_password as string, expectedSalt);
    statements.push(
      env.DB.prepare("UPDATE owners SET salt=?,verifier=? WHERE slot=? AND salt=?").bind(
        expectedSalt,
        newKey.toString("hex"),
        owner.slot,
        owner.salt,
      ),
    );
  }
  statements.push(
    env.DB.prepare(
      "DELETE FROM owner_sessions WHERE expires<=? OR (slot=? AND password_salt<>(SELECT salt FROM owners WHERE slot=?))",
    ).bind(now(), owner.slot, owner.slot),
    env.DB.prepare("DELETE FROM sign_in_limits WHERE key=?").bind("email:" + digest(email)),
    env.DB.prepare(
      `INSERT INTO owner_sessions(digest,slot,password_salt,expires)
      SELECT ?,slot,salt,? FROM owners WHERE slot=? AND salt=?`,
    ).bind(digest(token), now() + lifetime, owner.slot, expectedSalt),
  );
  const results = await env.DB.batch(statements);
  if (results.at(-1)?.meta.changes !== 1)
    return error("Your password changed. Sign in again.", 401);
  return json({ owner: { email: owner.email } }, 200, {
    "Set-Cookie": cookie(token, lifetime),
  });
}
