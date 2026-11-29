import { shopSender, submitShopEmail } from "./shopMail.ts";

/** Send the shop's first workspace link using its existing transactional mail account. */
export async function sendOwnerWelcome(slot: 1 | 2, env: Env): Promise<void> {
  const key = "owner_welcome_" + slot;
  await env.DB.prepare(
    `INSERT INTO settings(key,value_json)
     SELECT ?,json_object('recipient',email,'sender',?,'attempt',1,'state','pending','started',unixepoch())
     FROM owners WHERE slot=?
     ON CONFLICT(key) DO UPDATE SET
       value_json=json_set(excluded.value_json,'$.attempt',coalesce(json_extract(settings.value_json,'$.attempt'),1)+1),
       updated_at=CURRENT_TIMESTAMP
     WHERE json_extract(settings.value_json,'$.state')='rejected'
       AND json_extract(settings.value_json,'$.recipient')=json_extract(excluded.value_json,'$.recipient')
       AND coalesce(json_extract(settings.value_json,'$.sender'),'')<>json_extract(excluded.value_json,'$.sender')`,
  ).bind(key, shopSender, slot).run();
  const pending = await env.DB.prepare(
    `SELECT o.email, unixepoch()-json_extract(s.value_json,'$.started') age,
     json_extract(s.value_json,'$.sender') sender, coalesce(json_extract(s.value_json,'$.attempt'),1) attempt
     FROM settings s JOIN owners o ON o.slot=? AND o.email=json_extract(s.value_json,'$.recipient')
     WHERE s.key=? AND json_extract(s.value_json,'$.state')='pending'`,
  ).bind(slot, key).first<{ email: string; age: number; sender: string | null; attempt: number }>();
  if (!pending) return;
  const finish = (state: string, detail: string) => env.DB.prepare(
    `UPDATE settings SET value_json=json_set(value_json,'$.state',?,'$.detail',?),
     updated_at=CURRENT_TIMESTAMP WHERE key=? AND json_extract(value_json,'$.state')='pending'`,
  ).bind(state, detail, key).run();
  // Resend retains an idempotency key for 24 hours. Leave uncertain older sends for review.
  if (pending.age >= 23 * 3600 || pending.sender !== shopSender) {
    await finish("needs_review", "uncertain_previous_send");
    return;
  }
  const link = new URL("/", env.ALLOWED_ORIGIN).href;
  const response = await submitShopEmail(
    env,
    pending.email,
    "Your Cappy’s Electric Ledger workspace is ready",
    [
      "Your new shop workspace is ready. Open Cappy’s Electric Ledger on your phone or computer.",
      link,
      "Sign in with this email address and your shop password.",
      "For a first ride, tap a gauge to see what’s behind the number. Open Customers to see a customer card, or choose Billing → New invoice and add a second line for parts or labor. You can close the form before saving while you’re exploring.",
      "Enjoy the ride,\nCappy’s Electrical",
    ].join("\n\n"),
    ["cappys-owner-welcome-v1", slot, pending.attempt].join("-"),
  );
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500 &&
        ![408, 409, 425, 429].includes(response.status)) {
      const problem = await response.json<{ name?: string }>().catch(() => ({} as { name?: string }));
      const code = problem.name?.match(/^[a-z_]{1,60}$/)?.[0] ?? "email_rejected";
      await finish("rejected", response.status + " " + code);
      return;
    }
    throw new Error("Workspace email provider returned " + response.status);
  }
  const { id } = await response.json<{ id?: string }>();
  if (!id) throw new Error("Workspace email acceptance is unconfirmed");
  await finish("accepted", id);
}
