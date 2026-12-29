import type { CSSProperties } from "react";
import {
  UNIVERSE_DATA_LABEL,
  type DailyActionCount,
  type HeatmapCell,
  type ScoreDistribution,
  type UniverseDataState,
} from "@/lib/shared/universe-graph-policy";

/**
 * Inline-SVG charts for the full-universe page. No chart library: the plan
 * (NUAI-SIGNALS-01 §7) keeps dependencies flat, and both apps already draw
 * their graphs by hand. Every figure names its data date and source, so a chart
 * never reads as current when it is not.
 */

const W = 640;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 28, left: 40 };
const INNER_W = W - PAD.left - PAD.right;
const INNER_H = H - PAD.top - PAD.bottom;

const ACTION_FILL = { buy: "var(--uv-buy, #2f7d4f)", hold: "var(--uv-hold, #8a8f98)", sell: "var(--uv-sell, #b5473a)" } as const;

export function StateNotice({ state }: { state: UniverseDataState }) {
  return (
    <p role="status" data-state={state} className="universe-state">
      {UNIVERSE_DATA_LABEL[state]}
    </p>
  );
}

/** Stacked BUY / HOLD / SELL counts per session. */
export function ActionTimeline({
  days,
  source,
}: {
  days: readonly DailyActionCount[];
  source: string;
}) {
  const max = Math.max(1, ...days.map((d) => d.total));
  const slot = days.length > 0 ? INNER_W / days.length : INNER_W;
  const barW = Math.max(2, slot * 0.7);
  const latest = days.at(-1)?.date ?? "none";
  const label = `Stacked BUY, HOLD and SELL counts for ${days.length} sessions, latest ${latest}`;
  return (
    <figure className="universe-figure">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
        {days.map((d, i) => {
          const x = PAD.left + i * slot + (slot - barW) / 2;
          let y = PAD.top + INNER_H;
          return (["sell", "hold", "buy"] as const).map((k) => {
            const h = (d[k] / max) * INNER_H;
            y -= h;
            return <rect key={`${d.date}-${k}`} x={x} y={y} width={barW} height={h} fill={ACTION_FILL[k]} />;
          });
        })}
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + INNER_H} y2={PAD.top + INNER_H} stroke="currentColor" opacity="0.3" />
        <text x={PAD.left - 6} y={PAD.top + 10} textAnchor="end" fontSize="11" fill="currentColor">{max}</text>
        <text x={PAD.left - 6} y={PAD.top + INNER_H} textAnchor="end" fontSize="11" fill="currentColor">0</text>
      </svg>
      <p data-testid="action-legend">
        {(["buy", "hold", "sell"] as const).map((k) => (
          <span key={k} style={{ display: "inline-block", marginRight: "1rem" }}>
            <span aria-hidden="true" style={{ display: "inline-block", width: "0.8em", height: "0.8em", marginRight: "0.35em", background: ACTION_FILL[k] }} />
            {k.toUpperCase()}
          </span>
        ))}
      </p>
      <figcaption>
        Actions per session. Latest session {latest}. Source: {source}.
      </figcaption>
    </figure>
  );
}

/** Ten score bands with counts. */
export function ScoreHistogram({
  distribution,
  source,
  latestDate,
}: {
  distribution: ScoreDistribution;
  source: string;
  latestDate: string;
}) {
  const { buckets, invalid } = distribution;
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const slot = INNER_W / buckets.length;
  const barW = slot * 0.8;
  return (
    <figure className="universe-figure">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Score distribution across ${buckets.reduce((n, b) => n + b.count, 0)} cards`}>
        {buckets.map((b, i) => {
          const h = (b.count / max) * INNER_H;
          const x = PAD.left + i * slot + (slot - barW) / 2;
          return (
            <g key={b.from}>
              <rect x={x} y={PAD.top + INNER_H - h} width={barW} height={h} fill="currentColor" opacity="0.7" />
              <text x={x + barW / 2} y={H - 10} textAnchor="middle" fontSize="11" fill="currentColor">{b.from}</text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        Score bands, 0 to 100. Latest session {latestDate}. Source: {source}.
        {invalid > 0 ? ` ${invalid} cards had no valid score and are not counted.` : ""}
      </figcaption>
    </figure>
  );
}

/** One tile per ticker, strongest first. Colour is the action, opacity the score. */
export function ScoreHeatmap({
  cells,
  source,
  latestDate,
}: {
  cells: readonly HeatmapCell[];
  source: string;
  latestDate: string;
}) {
  return (
    <figure className="universe-figure">
      <div className="universe-heatmap" role="list" aria-label={`Heatmap of ${cells.length} tickers`}>
        {cells.map((c) => {
          const style: CSSProperties = {
            background: ACTION_FILL[c.action.toLowerCase() as "buy" | "hold" | "sell"],
            opacity: 0.35 + 0.65 * (Math.min(100, Math.max(0, c.score)) / 100),
          };
          return (
            <span key={`${c.universe}:${c.ticker}`} role="listitem" className="universe-tile" style={style} title={`${c.ticker} ${c.action} ${c.score}`}>
              {c.ticker}
            </span>
          );
        })}
      </div>
      <figcaption>
        Tickers by score, strongest first. Latest session {latestDate}. Source: {source}.
      </figcaption>
    </figure>
  );
}
