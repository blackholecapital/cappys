import { secret } from "./secrets.ts";

export async function submitShopEmail(
  env: Env,
  recipient: string,
  subject: string,
  text: string,
  idempotencyKey: string,
) {
  const key = await secret(env, "RESEND_API_KEY");
  return fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "idempotency-key": idempotencyKey,
    },
    body: JSON.stringify({
      from: "Cappy's Electrical <estimates@blackholecapital.xyz>",
      to: [recipient],
      subject,
      text,
    }),
  });
}
