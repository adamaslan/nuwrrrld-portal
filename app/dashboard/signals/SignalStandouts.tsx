import type { Bar, Standouts } from "@/lib/shared/signal-standouts";

interface Props {
  standouts: Standouts;
  /** Label for the 1-year chart's period, as shown on the page. */
  yearLabel: string;
}

function BarChart({ title, bars, unit, domain, empty, onPick }: {
  title: string;
  bars: Bar[];
  unit: string;
  domain: number;
  empty: string;
  onPick: (ticker: string) => void;
}) {
  const id = title.replace(/\W+/g, "-").toLowerCase();
  if (bars.length === 0) {
    return (
      <figure className="standout-chart">
        <figcaption>{title}</figcaption>
        <p className="signal-meta">{empty}</p>
      </figure>
    );
  }
  const rowH = 22;
  const labelW = 56;
  const valueW = 64;
  const width = 320;
  const plotW = width - labelW - valueW;
  const mid = labelW + plotW / 2;
  const height = bars.length * rowH + 4;
  const text = bars.map(b => `${b.ticker} ${b.value >= 0 ? "+" : ""}${b.value.toFixed(2)}${unit}`).join("; ");
  return (
    <figure className="standout-chart">
      <figcaption id={id}>{title}</figcaption>
      <svg role="img" aria-labelledby={id} viewBox={`0 0 ${width} ${height}`} width="100%">
        <desc>{text}</desc>
        <line x1={mid} x2={mid} y1={0} y2={height} className="standout-axis" />
        {bars.map((b, i) => {
          const y = i * rowH + 2;
          const len = Math.min(1, Math.abs(b.value) / domain) * (plotW / 2);
          const x = b.value >= 0 ? mid : mid - len;
          const cls = b.value >= 0 ? "standout-bar standout-bar--up" : "standout-bar standout-bar--down";
          return (
            <g key={b.ticker} className="standout-row" onClick={() => onPick(b.ticker)} style={{ cursor: "pointer" }}>
              <text x={0} y={y + 14} className="standout-label">{b.ticker}</text>
              <rect x={x} y={y + 4} width={Math.max(len, 1)} height={rowH - 8} className={cls} />
              <text x={width} y={y + 14} textAnchor="end" className="standout-value">
                {b.value >= 0 ? "+" : ""}{b.value.toFixed(2)}{unit}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export function SignalStandouts({ standouts, yearLabel }: Props) {
  const pick = (ticker: string) => {
    const el = document.getElementById(`signal-${ticker}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const domainOf = (bars: Bar[], floor: number) => Math.max(floor, ...bars.map(b => Math.abs(b.value)));
  return (
    <section className="signal-standouts" aria-label="Today's standout signals">
      <h2 className="signal-standouts-title">Today&apos;s standouts</h2>
      <div className="standout-grid">
        <BarChart
          title="Strongest scores"
          bars={standouts.strongest}
          unit=""
          domain={1}
          empty="No fresh signals with a score yet."
          onPick={pick}
        />
        <BarChart
          title="Biggest 1-day moves"
          bars={standouts.moves}
          unit="%"
          domain={domainOf(standouts.moves, 1)}
          empty="No fresh 1-day returns to compare."
          onPick={pick}
        />
        <BarChart
          title={`Top signals, ${yearLabel}`}
          bars={standouts.leaders}
          unit="%"
          domain={domainOf(standouts.leaders, 1)}
          empty="No 1-year returns for the top signals yet."
          onPick={pick}
        />
      </div>
      <p className="signal-meta">Picks are chosen by rule, not by a forecast. Past moves do not predict future ones.</p>
    </section>
  );
}
