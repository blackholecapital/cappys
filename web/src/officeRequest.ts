import type { Customer } from "../../shared/model";
import type { Editor } from "./Forms";

// A spoken or typed instruction opens the same editable forms as the shop buttons.
export function officeRequest(
  message: string,
  customers: Customer[],
): Editor | { type: "record"; id: string } | undefined {
  const text = message.trim().toLowerCase();
  const matched = customers.filter((c) => {
    const escaped = c.name
      .trim()
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?:^|[^\\p{L}\\p{N}])" + escaped + "(?=$|[^\\p{L}\\p{N}])", "u").test(text);
  });
  const id = matched.length === 1 ? matched[0].id : undefined;
  if (/^(?:please )?(?:find|look up|open|show me)\b/.test(text) && id)
    return { type: "record", id };
  if (
    !/^(?:please )?(?:can you |could you |i (?:need|want) (?:to )?)?(?:create|make|write|start|draft|set up|book|schedule|add|new)\b/.test(
      text,
    )
  )
    return;
  if (/\b(?:appointment|visit)\b/.test(text)) return { type: "appointment", customerId: id };
  if (
    /\b(recurring|monthly|weekly|quarterly|yearly)\b/.test(text) &&
    /\b(bill|billing|schedule|plan)\b/.test(text)
  )
    return { type: "schedule", customerId: id };
  if (/\b(invoice|bill)\b/.test(text)) {
    const dollars = message.match(/\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\b/);
    return { type: "invoice", customerId: id, amount: dollars?.[1].replaceAll(",", "") };
  }
  if (/\b(estimate|quote)\b/.test(text))
    return { type: "estimate", customerId: id, notes: message };
  if (/\b(customer|contact)\b/.test(text)) return { type: "customer" };
}
