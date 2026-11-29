import { useEffect, useState } from "react";
import { CreditCard, TicketPercent, Zap } from "lucide-react";
import { cadence, lineTotal, type GuestOrder } from "../../shared/business";
import { api, dateText, ErrorLine, jsonBody, money, useAction } from "./ui";
export default function PayMeGuest({ token }: { token: string }) {
  const [o, set] = useState<GuestOrder>(),
    [issue, setIssue] = useState(""),
    [code, setCode] = useState(""),
    [entered, setEntered] = useState(""),
    [nonce, retry] = useState(0);
  const { busy, error, run } = useAction(),
    path = "/api/public/checkout/" + token;
  useEffect(() => {
    let live = true;
    set(undefined);
    setIssue("");
    api<GuestOrder>(path)
      .then((v) => {
        if (live) {
          set(v);
          setCode(v.code);
          setEntered(v.selection_code);
        }
      })
      .catch((e) => {
        if (live) setIssue(e.message);
      });
    return () => {
      live = false;
    };
  }, [path, nonce]);
  const closed =
    o &&
    (o.kind === "invoice" ? o.status !== "open" : !["pending", "setup_pending"].includes(o.status));
  return (
    <main className="guest-wrap">
      <article className="guest-checkout">
        <header className="guest-heading">
          <Zap size={25} />
          <span>{o?.settings.shop_name || "Cappy’s Electrical"}</span>
          <small>PayMe checkout</small>
        </header>
        {!o ? (
          <section>
            <ErrorLine text={issue} />
            {issue ? (
              <button className="subtle" onClick={() => retry((x) => x + 1)}>
                Try again
              </button>
            ) : (
              <p role="status">Opening payment request…</p>
            )}
          </section>
        ) : (
          <section>
            <small>{o.reference}</small>
            <h1>
              {o.kind === "recurring"
                ? "Recurring service"
                : closed
                  ? "Invoice paid"
                  : "Invoice payment"}
            </h1>
            {closed ? (
              <p>
                {o.kind === "invoice"
                  ? "This invoice has been settled."
                  : "This authorization is closed. Contact the shop with any questions."}
              </p>
            ) : (
              <>
                <div className="guest-lines">
                  {o.lines.map((l, i) => (
                    <div key={i}>
                      <span>
                        <strong>{l.description}</strong>
                        <small>
                          {l.qty} × {money(l.unit_cents)}
                        </small>
                      </span>
                      <b>{money(lineTotal(l))}</b>
                    </div>
                  ))}
                </div>
                <div className="ledger-totals">
                  <span>
                    Subtotal <b>{money(o.subtotal)}</b>
                  </span>
                  {o.tax > 0 && (
                    <span>
                      Tax <b>{money(o.tax)}</b>
                    </span>
                  )}
                  {o.credit > 0 && (
                    <span>
                      Prior payments <b>−{money(o.credit)}</b>
                    </span>
                  )}
                  {o.discount > 0 && (
                    <span>
                      {o.code} <b>−{money(o.discount)}</b>
                    </span>
                  )}
                  <strong>
                    {o.kind === "invoice" ? "Balance due" : cadence(o.interval) + " payment"}{" "}
                    <b>{money(o.total)}</b>
                  </strong>
                </div>
                {o.due && (
                  <p>
                    {o.kind === "invoice" ? "Due " : "First bill "}
                    {dateText(o.due)}
                  </p>
                )}
                {o.can_coupon && (
                  <form
                    className="coupon-entry"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const v = await api<GuestOrder>(
                          path + "/quote",
                          jsonBody("POST", { code }),
                        );
                        set(v);
                        setCode(v.code);
                        setEntered(v.selection_code);
                      });
                    }}
                  >
                    <label>
                      <TicketPercent size={16} />
                      Coupon code
                      <input
                        maxLength={40}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        autoCapitalize="characters"
                      />
                    </label>
                    <button className="subtle" disabled={busy}>
                      Apply
                    </button>
                  </form>
                )}
                {o.kind === "recurring" && (
                  <p className="hint">
                    The amount shown repeats {cadence(o.interval).toLowerCase()} after authorization
                    {o.discount ? " with this discount on each renewal" : ""}.
                  </p>
                )}
                {o.can_pay || (o.total === 0 && o.kind === "invoice") ? (
                  <button
                    className="primary guest-pay"
                    disabled={busy || (o.can_coupon && code.trim().toUpperCase() !== entered)}
                    onClick={() =>
                      void run(async () => {
                        const v = await api<{ url?: string; settled?: boolean }>(
                          path + "/start",
                          jsonBody("POST", { code: o.selection_code }),
                        );
                        if (v.settled) {
                          retry((n) => n + 1);
                          return;
                        }
                        if (!v.url || new URL(v.url).origin !== "https://checkout.stripe.com")
                          throw Error("The payment processor could not open checkout.");
                        window.location.assign(v.url);
                      })
                    }
                  >
                    <CreditCard size={17} />
                    {busy
                      ? "Opening…"
                      : o.kind === "recurring"
                        ? "Authorize recurring payment"
                        : o.total === 0
                          ? "Redeem coupon"
                          : "Pay by card"}
                  </button>
                ) : (
                  <p className="manual-hint">Contact the shop to arrange payment.</p>
                )}
                <ErrorLine text={error} />
              </>
            )}
            {(o.settings.manual || o.settings.paypal || o.settings.venmo) && !closed && (
              <aside>
                <h3>Other ways to pay</h3>
                <p className="preserve">{o.settings.manual}</p>
                {o.settings.paypal && <p>PayPal · {o.settings.paypal}</p>}
                {o.settings.venmo && <p>Venmo · {o.settings.venmo}</p>}
              </aside>
            )}
            <footer>
              {o.settings.email && <a href={"mailto:" + o.settings.email}>{o.settings.email}</a>}
              {o.settings.phone && <a href={"tel:" + o.settings.phone}>{o.settings.phone}</a>}
              <small>{o.settings.footer}</small>
            </footer>
          </section>
        )}
      </article>
    </main>
  );
}
