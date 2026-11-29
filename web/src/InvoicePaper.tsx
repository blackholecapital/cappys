import { Zap } from "lucide-react";
import { invoiceLines, lineTotal, type Engine } from "../../shared/business";
import type { Invoice } from "../../shared/model";
import { dateText, money, Status } from "./ui";
export function InvoicePaper({
  invoice: i,
  engine,
  logoVersion,
}: {
  invoice: Invoice;
  engine: Engine;
  logoVersion: string;
}) {
  const d = i.details || {},
    s = d.shop || engine.config,
    lines = invoiceLines(i),
    tax = d.tax_cents || 0,
    balance = i.status === "paid" ? 0 : i.amount_cents - i.opening_credit_cents;
  return (
    <article className="invoice-paper business-paper">
      <header>
        <div>
          <span className="invoice-emblem">
            {logoVersion ? (
              <img
                className="invoice-shop-logo"
                alt=""
                src={"/api/media/logo?v=" + encodeURIComponent(logoVersion)}
              />
            ) : (
              <span className="instrument-mark" aria-hidden="true">
                <Zap size={18} />
              </span>
            )}{" "}
            {s.shop_name}
          </span>
          {[s.address, s.phone, s.email].filter(Boolean).map((v, k) => (
            <small key={k}>{v}</small>
          ))}
        </div>
        <div>
          <h3>Invoice</h3>
          <b>{i.reference}</b>
          <Status value={i.status} />
        </div>
      </header>
      <div className="paper-address">
        <div>
          <small>Bill to</small>
          <strong>{d.company || d.customer || i.customer_name}</strong>
          {d.contact && d.contact !== (d.company || d.customer) && <span>{d.contact}</span>}
          {d.address && <span>{d.address}</span>}
          {d.email && <span>{d.email}</span>}
          {d.service && d.service !== d.address && <span>Service at {d.service}</span>}
        </div>
        <div>
          {i.created_at && (
            <span>
              Issued <b>{dateText(i.created_at)}</b>
            </span>
          )}
          {i.due_date && (
            <span>
              Due <b>{dateText(i.due_date)}</b>
            </span>
          )}
          {d.po && (
            <span>
              PO / job <b>{d.po}</b>
            </span>
          )}
        </div>
      </div>
      <table className="paper-lines">
        <thead>
          <tr>
            <th>Description</th>
            <th>Qty</th>
            <th>Rate</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, k) => (
            <tr key={k}>
              <td>{l.description}</td>
              <td>{l.qty}</td>
              <td>{money(l.unit_cents)}</td>
              <td>{money(lineTotal(l))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ledger-totals">
        <span>
          Subtotal <b>{money((i.gross_cents ?? i.amount_cents) - tax)}</b>
        </span>
        {!!i.discount_cents && (
          <span>
            Coupon {i.coupon_code}
            <b>−{money(i.discount_cents)}</b>
          </span>
        )}
        {tax > 0 && (
          <span>
            Tax<b>{money(tax)}</b>
          </span>
        )}
        <span>
          Invoice total<b>{money(i.amount_cents)}</b>
        </span>
        {i.opening_credit_cents > 0 && (
          <span>
            Prior payments<b>−{money(i.opening_credit_cents)}</b>
          </span>
        )}
        <strong>
          Balance due<b>{money(balance)}</b>
        </strong>
      </div>
      {d.notes && <p className="preserve">{d.notes}</p>}
      {s.footer && <footer>{s.footer}</footer>}
    </article>
  );
}
