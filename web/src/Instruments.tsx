import { useId } from "react";
import type { Metrics } from "../../shared/model";
import { money } from "./ui";

function point(angle: number, radius: number) {
  const a = (angle * Math.PI) / 180;
  return { x: 100 + Math.sin(a) * radius, y: 100 - Math.cos(a) * radius };
}
function niceMax(value: number, floor: number) {
  const n = Math.max(value, floor),
    unit = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 4, 5, 8, 10].find((k) => k * unit >= n) || 10) * unit;
}
function Dial({
  name,
  value,
  caption,
  currency,
  minimum,
}: {
  name: string;
  value: number | null;
  caption: string;
  currency?: boolean;
  minimum: number;
}) {
  const id = useId().replace(/:/g, ""),
    raw = (value ?? 0) / (currency ? 100 : 1),
    max = niceMax(raw, minimum);
  const angle = -124 + Math.min(raw / max, 1) * 248;
  const scale = (n: number) =>
    new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  const readout = value === null ? "—" : currency ? money(value) : String(value);
  return (
    <figure className="instrument">
      <div className="bezel">
        <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
          <defs>
            <radialGradient id={"face" + id} cx=".38" cy=".27" r=".83">
              <stop stopColor="#fff8df" />
              <stop offset=".68" stopColor="#eee4c8" />
              <stop offset="1" stopColor="#c5b995" />
            </radialGradient>
          </defs>
          <circle cx="100" cy="100" r="98" fill={"url(#face" + id + ")"} />
          <circle cx="100" cy="100" r="91" fill="none" stroke="#afa889" strokeWidth=".7" />
          {Array.from({ length: 41 }, (_, i) => {
            const a = -124 + i * 6.2,
              major = i % 5 === 0,
              p = point(a, 86),
              q = point(a, major ? 73 : 80);
            return (
              <line
                key={i}
                x1={p.x}
                y1={p.y}
                x2={q.x}
                y2={q.y}
                stroke={i > 34 ? "#aa472c" : "#263b33"}
                strokeWidth={major ? 2.6 : 1.2}
              />
            );
          })}
          {[0, 1, 2, 3, 4].map((i) => {
            const p = point(-124 + i * 62, 61);
            return (
              <text key={i} x={p.x} y={p.y + 4} textAnchor="middle" className="dial-numbers">
                {scale((max * i) / 4)}
              </text>
            );
          })}
          <text x="100" y="68" textAnchor="middle" className="dial-unit">
            {currency ? "USD" : name.includes("Calls") ? "CALLS" : "ESTIMATES"}
          </text>
          <g transform={"rotate(" + angle + " 100 100)"}>
            <path
              d="M97 112 99 29 101 25 103 112Z"
              fill="#a44225"
              stroke="#7f341d"
              strokeWidth=".7"
            />
          </g>
          <circle cx="100" cy="100" r="7" fill="#27322d" stroke="#8e8d7d" strokeWidth="2" />
          <circle cx="99" cy="99" r="2" fill="#e1dac8" />
          <rect
            x="26"
            y="126"
            width="148"
            height="33"
            rx="4"
            fill="#2a302b"
            stroke="#a79d80"
            strokeWidth="2"
          />
          <text
            x="100"
            y="150"
            textAnchor="middle"
            className="dial-value"
            fontSize={
              readout.length > 10 ? 17 : readout.length > 8 ? 20 : readout.length > 6 ? 23 : 26
            }
          >
            {readout}
          </text>
          <path
            d="M83 172H94m12 0h11m-16-5-4 6h4l-2 5 7-8h-5z"
            stroke="#8a7958"
            strokeWidth="1"
            fill="#947d54"
          />
        </svg>
      </div>
      <figcaption>
        <b>{name}</b>
        <span>{caption}</span>
        <span className="sr-only">{readout}</span>
      </figcaption>
    </figure>
  );
}
export default function Instruments({ metrics }: { metrics: Metrics | null }) {
  return (
    <section className="instruments" aria-label="Shop instruments">
      <i className="screw tl" />
      <i className="screw tr" />
      <i className="screw bl" />
      <i className="screw br" />
      <Dial
        name="Payments received"
        value={metrics?.paid_month_cents ?? null}
        currency
        caption="This month"
        minimum={1000}
      />
      <Dial
        name="Coming due"
        value={metrics?.coming_due_cents ?? null}
        currency
        caption="Next seven days"
        minimum={1000}
      />
      <Dial
        name="Open estimates"
        value={metrics?.open_estimates ?? null}
        caption="In progress"
        minimum={20}
      />
      <Dial
        name="Calls answered"
        value={metrics?.calls_answered ?? null}
        caption="This month"
        minimum={20}
      />
    </section>
  );
}
