import { sendOwnerWelcome } from "./ownerWelcome.ts";
import { submitShopEmail } from "./shopMail.ts";

export async function handleQueue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    try {
      const body = message.body;
      if (!body || typeof body !== "object" || !("type" in body)) {
        throw new Error("Unknown job payload");
      }
      if (body.type === "estimate.approved" && "estimate_id" in body && typeof body.estimate_id === "string") {
        await sendEstimate(body.estimate_id, env);
      } else if (body.type === "owner.welcome" && "owner_slot" in body &&
                 (body.owner_slot === 1 || body.owner_slot === 2)) {
        await sendOwnerWelcome(body.owner_slot, env);
      } else {
        throw new Error("Unknown job payload");
      }
      message.ack();
    } catch (cause) {
      console.error(
        JSON.stringify({
          event: "job_failed",
          cause: cause instanceof Error ? cause.message : String(cause),
        }),
      );
      message.retry();
    }
  }
}

async function sendEstimate(estimateId: string, env: Env): Promise<void> {
  const record = await env.DB.prepare(
    `
    SELECT e.id, e.summary, e.total_cents, e.emailed_at, e.status, coalesce(m.recipient_name,c.name) name, coalesce(m.recipient,c.email) email
    FROM estimates e LEFT JOIN customers c ON c.id = e.customer_id LEFT JOIN estimate_email m ON m.estimate_id=e.id
    WHERE e.id = ?
  `,
  )
    .bind(estimateId)
    .first<{
      id: string;
      summary: string;
      total_cents: number;
      emailed_at: string | null;
      status: string;
      name: string | null;
      email: string | null;
    }>();
  if (!record) throw new Error("Estimate not found");
  if (!record.email || record.emailed_at || record.status !== "approved") return;
  const response = await submitShopEmail(
    env,
    record.email,
    "Estimate from Cappy's Electrical",
    `Hello ${record.name || ""},\n\n${record.summary}\n\nEstimated total: $${(record.total_cents / 100).toFixed(2)}\n\nCappy's Electrical\nWe Repair Everything Electrical`,
    "cappys-estimate-" + estimateId,
  );
  if (!response.ok) throw new Error(`Email provider returned ${response.status}`);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE estimates SET emailed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?",
    ).bind(estimateId),
    env.DB.prepare("UPDATE estimate_email SET state='sent' WHERE estimate_id=?").bind(estimateId),
  ]);
}
