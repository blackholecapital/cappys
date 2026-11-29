import { useId, useState } from "react";
import { ArrowUpRight, CalendarDays, Clock3, ReceiptText, Wallet, Zap } from "lucide-react";
import type { Metrics } from "../../shared/model";
import { Modal, money } from "./ui";
import engraving from "./assets/electric-engraving.webp";

type Reading = {
  name: string;
  value: number | null;
  unit: "money" | "count" | "percent";
  floor: number;
  note: string;
  destination: string;
  link: string;
};
const display = (r: Reading) =>
  r.value === null
    ? "—"
    : r.unit === "money"
      ? money(r.value)
      : r.value + (r.unit === "percent" ? "%" : "");
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
function stepMax(value: number, min: number) {
  const n = Math.max(min, value),
    unit = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 4, 5, 8, 10].find((k) => k * unit >= n) || 10) * unit;
}
function point(angle: number, r: number) {
  const a = (angle * Math.PI) / 180;
  return [120 + Math.sin(a) * r, 120 - Math.cos(a) * r];
}
function Instrument({
  reading: r,
  art,
  large,
  open,
}: {
  reading: Reading;
  art: number;
  large?: boolean;
  open: () => void;
}) {
  const id = useId().replace(/:/g, ""),
    raw = (r.value ?? 0) / (r.unit === "money" ? 100 : 1);
  const max = r.unit === "percent" ? 100 : stepMax(raw, r.floor),
    angle = -108 + 216 * Math.min(raw / max, 1);
  const value = display(r);
  return (
    <button
      type="button"
      className={"mechanical-dial " + (large ? "principal" : "companion")}
      onClick={open}
      aria-label={r.name + ", " + value + ". View details"}
    >
      <span className="metal-ring">
        <svg viewBox="0 0 240 240" aria-hidden="true">
          <defs>
            <radialGradient id={id + "ivory"} cx="48%" cy="42%" r="64%">
              <stop stopColor="#fff4ce" />
              <stop offset=".76" stopColor="#f7db9f" />
              <stop offset=".94" stopColor="#d8a563" />
              <stop offset="1" stopColor="#935b36" />
            </radialGradient>
            <linearGradient id={id + "plate"} x2="0" y2="1">
              <stop stopColor="#732d25" />
              <stop offset=".44" stopColor="#4a1e1b" />
              <stop offset="1" stopColor="#2e1815" />
            </linearGradient>
            <linearGradient id={id + "gold"}>
              <stop stopColor="#6f452a" />
              <stop offset=".27" stopColor="#f1d79a" />
              <stop offset=".55" stopColor="#aa7744" />
              <stop offset=".82" stopColor="#f6df9d" />
              <stop offset="1" stopColor="#764b2e" />
            </linearGradient>
            <clipPath id={id + "vignette"}>
              <ellipse cx="120" cy="111" rx="72" ry="52" />
            </clipPath>
          </defs>
          <circle
            cx="120"
            cy="120"
            r="119"
            fill={"url(#" + id + "ivory)"}
            stroke="#38271e"
            strokeWidth="2.5"
          />
          <circle cx="120" cy="120" r="112.5" fill="none" stroke="#8d6747" strokeWidth=".75" />
          {Array.from({ length: 49 }, (_, i) => {
            const a = -108 + (i * 216) / 48,
              major = i % 6 === 0,
              mid = i % 3 === 0;
            const [x1, y1] = point(a, 108),
              [x2, y2] = point(a, major ? 96 : mid ? 99 : 103);
            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={i > 42 && r.unit !== "percent" ? "#9d3329" : "#30261d"}
                strokeWidth={major ? 2.4 : 1}
              />
            );
          })}
          <ellipse
            cx="120"
            cy="111"
            rx="73.2"
            ry="53.2"
            fill="none"
            stroke="#ad814e"
            strokeWidth=".8"
          />
          <g clipPath={"url(#" + id + "vignette)"}>
            <svg
              x="45"
              y="61"
              width="150"
              height="101"
              viewBox={art * 490 + " 0 490 490"}
              preserveAspectRatio="xMidYMin slice"
              overflow="hidden"
            >
              <image href={engraving} width="1470" height="490" />
            </svg>
          </g>
          {Array.from({ length: 5 }, (_, i) => {
            const [x, y] = point(-108 + i * 54, 84);
            return (
              <text key={i} x={x} y={y + 4} textAnchor="middle" className="scale-label">
                {compact.format((max * i) / 4)}
                {r.unit === "percent" ? "%" : ""}
              </text>
            );
          })}
          {r.value !== null && (
            <g transform={"rotate(" + angle + " 120 120)"}>
              <path
                d="M117.7 132 118 111 119.2 31 121 25 122.5 115 122.2 132Z"
                fill="#9b241d"
                stroke="#5e231e"
                strokeWidth="1"
              />
              <path d="M120 119 120.4 33" stroke="#ff926a" strokeWidth="1" />
            </g>
          )}
          <circle
            cx="120"
            cy="120"
            r="6.7"
            fill={"url(#" + id + "gold)"}
            stroke="#563d28"
            strokeWidth="1.8"
          />
          <circle cx="120" cy="120" r="2.4" fill="#502a1e" />
          <path
            d="M21 158 Q120 139 219 158 L214 179 Q120 165 26 179Z"
            fill={"url(#" + id + "plate)"}
            stroke={"url(#" + id + "gold)"}
            strokeWidth="2.1"
          />
          <text x="120" y="165" textAnchor="middle" className="face-title">
            {r.name.toUpperCase()}
          </text>
          <rect
            x="49"
            y="181"
            width="142"
            height="29"
            rx="9"
            fill="#32251c"
            stroke={"url(#" + id + "gold)"}
            strokeWidth="2.5"
          />
          <text
            x="120"
            y="203"
            textAnchor="middle"
            className="mechanical-value"
            fontSize={Math.min(26, 206 / (value.length || 1))}
          >
            {value}
          </text>
          <path
            d="M99 215q13 0 16 4m10 0q3-4 16-4m-20-3-4 6h3l-1 4 5-7h-3Z"
            fill="#7e5836"
            stroke="#987344"
            strokeWidth=".85"
          />
        </svg>
      </span>
    </button>
  );
}
const littleIcons = [Wallet, Clock3, ReceiptText, CalendarDays];
function SmallInstrument({
  reading: r,
  index,
  open,
}: {
  reading: Reading;
  index: number;
  open: () => void;
}) {
  const Icon = littleIcons[index];
  return (
    <button
      className="pilot-gauge"
      type="button"
      onClick={open}
      aria-label={r.name + ", " + display(r) + ". View details"}
    >
      <span className="pilot-face">
        <i className="pilot-ticks" />
        <Icon aria-hidden="true" />
        <strong>{display(r)}</strong>
      </span>
      <span>{r.name}</span>
    </button>
  );
}
export default function Instruments({ metrics: m }: { metrics: Metrics | null }) {
  const [selected, setSelected] = useState<number | null>(null);
  const vals: Reading[] = [
    {
      name: "Daily cash in",
      value: m?.paid_today_cents ?? null,
      unit: "money",
      floor: 1000,
      note: "Invoice payments and recurring receipts received today, in the shop’s Eastern time zone.",
      link: "Open billing",
      destination: "#billing",
    },
    {
      name: "Recurring plans",
      value: m?.active_plans ?? null,
      unit: "count",
      floor: 4,
      note: "Recurring plans with active payment authorization.",
      link: "Open recurring billing",
      destination: "#billing/recurring",
    },
    {
      name: "Invoices paid",
      value: m?.invoice_count ? Math.round((100 * m.paid_invoices) / m.invoice_count) : null,
      unit: "percent",
      floor: 100,
      note: m?.invoice_count
        ? m.paid_invoices + " of " + m.invoice_count + " one-time invoices have been paid in full."
        : "A percentage appears after the first invoice is recorded.",
      link: "Open invoices",
      destination: "#billing",
    },
    {
      name: "Outstanding",
      value: m?.receivable_cents ?? null,
      unit: "money",
      floor: 1000,
      note: "Balance remaining on open one-time invoices, after applied credits.",
      link: "Open invoices",
      destination: "#billing",
    },
    {
      name: "Late accounts",
      value: m?.overdue_accounts ?? null,
      unit: "count",
      floor: 4,
      note: "Customers with at least one open invoice past its due date.",
      link: "Open invoices",
      destination: "#billing",
    },
    {
      name: "Due in 7 days",
      value: m?.coming_due_cents ?? null,
      unit: "money",
      floor: 1000,
      note: "Open invoice balances and scheduled bills due today through the next six days.",
      link: "Open billing",
      destination: "#billing",
    },
    {
      name: "Open visits",
      value: m?.open_visits ?? null,
      unit: "count",
      floor: 4,
      note: "Appointment requests and booked visits that are still open.",
      link: "Open shop desk",
      destination: "#home/desk",
    },
  ];
  const group = (indices: number[]) => (
    <div className="pilot-pair">
      {indices.map((i) => (
        <SmallInstrument key={i} index={i - 3} reading={vals[i]} open={() => setSelected(i)} />
      ))}
    </div>
  );
  const chosen = selected === null ? null : vals[selected];
  return (
    <>
      <section className="cockpit" aria-label="Shop instruments">
        {["port", "starboard"].map((side) => (
          <svg
            key={side}
            className={"tank-pinstripe " + side}
            viewBox="0 0 180 150"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2 124V38Q2 4 37 4H165M9 112V40Q9 11 40 11H138M10 69C15 32 35 25 73 22C50 29 37 40 32 57C45 41 61 35 90 31C57 42 49 56 47 72M13 85C20 65 29 57 40 51C26 68 24 83 25 104M101 21l8-3 8 1-9 3Z"
              stroke="currentColor"
              strokeWidth="1.2"
            />
          </svg>
        ))}
        <i className="fastener top-left" />
        <i className="fastener top-right" />
        <i className="fastener bottom-left" />
        <i className="fastener bottom-right" />
        <div className="cluster-large">
          <Instrument reading={vals[0]} art={1} large open={() => setSelected(0)} />
        </div>
        <div className="cluster-left">
          <Instrument reading={vals[1]} art={0} open={() => setSelected(1)} />
        </div>
        <div className="cluster-right">
          <Instrument reading={vals[2]} art={2} open={() => setSelected(2)} />
        </div>
        <div className="pilot-left">{group([3, 4])}</div>
        <div className="pilot-right">{group([5, 6])}</div>
        <div className="wing-bolt" aria-hidden="true">
          <i />
          <Zap size={15} fill="currentColor" />
          <i />
        </div>
      </section>
      {chosen && (
        <Modal title={chosen.name} close={() => setSelected(null)}>
          <div className="reading-detail">
            <strong>{display(chosen)}</strong>
            <p>{chosen.note}</p>
            {selected === 0 && m && (
              <small>Received this month · {money(m.paid_month_cents)}</small>
            )}
            <a
              className="subtle button"
              href={chosen.destination}
              onClick={() => setSelected(null)}
            >
              {chosen.link}
              <ArrowUpRight size={16} />
            </a>
          </div>
        </Modal>
      )}
    </>
  );
}
