// PICK 1 — hand-rolled SVG renderer for a ChartModel (FIB-ICHIMOKU-MA.md S13.3).
//
// Pure geometry + string building: reads MODEL fields only, computes no indicator
// value, touches no DOM. Ported to TypeScript from the homebase harness
// (harness/sndk-renderer-test/svg_render.js). Unit-tested in __tests__/signal-chart.test.ts.
//
// Robustness contract (each item has a test):
//   - the price domain covers every drawn series, so nothing escapes the pane;
//     both panes are also clip-pathed as a backstop
//   - a flat or empty series never divides by zero
//   - null / NaN / ragged-length cloud arrays split into runs instead of drawing garbage
//   - adjacent cloud runs meet at the interpolated twist, not one slot apart
//   - right-edge labels never overlap, never leave the price pane, and get a leader
//     tick whenever staggering moved them off their line
//   - markers point the same way as the other two renderers (bull = up, below the bar)
 

export type Num = number | null | undefined;
export interface ChartBar { o?: Num; h?: Num; l?: Num; c?: Num; v?: Num }
export interface ChartLevel { price?: Num; label?: string; source?: string; strength?: string }
export interface ChartLine { id: string; label?: string; defaultVisible?: boolean; values?: Num[] }
export interface ChartCloud { upper?: Num[]; lower?: Num[]; bullish?: (boolean | null | undefined)[] }
export interface ChartMarker { i?: number; side?: "bull" | "bear"; kind?: string; label?: string; experimental?: boolean }
export interface ChartModel {
  ticker?: string;
  dates?: string[];
  futureDates?: string[];
  bars?: ChartBar[];
  lines?: ChartLine[];
  cloud?: ChartCloud;
  levels?: ChartLevel[];
  markers?: ChartMarker[];
  source?: string;
  feed?: string;
  adjustment?: string;
  codeVersion?: string;
}
export interface ChartTokens {
  bull: string; bear: string; violet: string; aqua: string; orange: string;
  ink: string; inkDim: string; inkMute: string; grid: string; surface: string;
}
/** Black-and-white page with the same buy / sell greens and reds the other universe graphs use. */
export const DEFAULT_TOKENS: ChartTokens = {
  bull: "#2f7d4f", bear: "#b5473a", violet: "#5b4b8a", aqua: "#2a7f8f", orange: "#9a6a1f",
  ink: "#111111", inkDim: "#555555", inkMute: "#6b6b6b", grid: "#d9d9d9", surface: "#ffffff",
};
/** Near-black page, grey structure lines, red for down and cyan-blue for up (the matplotlib look). */
export const DARK_TOKENS: ChartTokens = {
  bull: "#3fb6e8", bear: "#e0443a", violet: "#c8c8cf", aqua: "#6fb4dd", orange: "#8c8c94",
  ink: "#e8e8ea", inkDim: "#a0a0a8", inkMute: "#8a8a92", grid: "#2a2a30", surface: "#0b0b0d",
};
export interface CloudPoint { k: number; upper: number; lower: number }
export interface CloudRun { bullish: boolean; points: CloudPoint[] }


export const LAYOUT = {
  W: 1140, PAD_L: 8, PAD_R: 150, PAD_TOP: 14,
  PRICE_H: 340, VOL_H: 90, GAP: 6, FOOTER_H: 34,
  DOMAIN_PAD: 0.06, LABEL_MIN_GAP: 11, TARGET_TICKS: 5,
  CANDLE_BODY_RATIO: 0.62, MARKER_OFFSET: 12, MARKER_HALF: 5,
  // Phone variant: FONT_SCALE > 1 enlarges every text size, COMPACT 1 shortens the right-edge labels.
  FONT_SCALE: 1, COMPACT: 0, ID_SUFFIX: ""
};

// Layout for phones: the whole chart fits a ~340px card with no sideways scroll.
export const COMPACT_LAYOUT: Partial<typeof LAYOUT> = {
  W: 420, PAD_L: 6, PAD_R: 112, PAD_TOP: 16, PRICE_H: 330, VOL_H: 80, GAP: 8, FOOTER_H: 40,
  LABEL_MIN_GAP: 16, MARKER_OFFSET: 14, MARKER_HALF: 6, FONT_SCALE: 1.5, COMPACT: 1, ID_SUFFIX: "-m"
};

function shortLabel(label: string | undefined, price: number) {
  const t = String(label || "").replace(/^Resistance /, "R").replace(/^Support /, "S").slice(0, 8).trim();
  return t + " " + price.toFixed(price >= 100 ? 0 : 1);
}

function isNum(v: unknown): v is number { return typeof v === "number" && isFinite(v); }

function esc(s: unknown) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmt(v: number) { return v.toFixed(1); }

// ---- scales ---------------------------------------------------------------

// Every price a renderer will draw must be inside the domain. The original
// renderer left line values out, so SMA 200 (min 775 vs. a ~928 floor) was drawn
// straight through the volume pane.
export function priceDomain(model: ChartModel, padFrac?: number | null) {
  let lo = Infinity, hi = -Infinity;
  function take(v: Num) { if (isNum(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  (model.bars || []).forEach(function (b) { take(b.h); take(b.l); take(b.o); take(b.c); });
  (model.levels || []).forEach(function (l) { take(l.price); });
  const cloud = model.cloud || {};
  (cloud.upper || []).forEach(take);
  (cloud.lower || []).forEach(take);
  (model.lines || []).forEach(function (line) {
    if (line.defaultVisible) (line.values || []).forEach(take);
  });
  if (lo === Infinity) { lo = 0; hi = 1; }
  if (hi - lo < 1e-9) {
    const half = Math.max(Math.abs(hi) * 0.01, 0.5);
    lo -= half; hi += half;
  }
  const pad = (hi - lo) * (padFrac == null ? LAYOUT.DOMAIN_PAD : padFrac);
  return { min: lo - pad, max: hi + pad };
}

// 1-2-5 "nice" ticks inside [min, max], so gridline labels read 1200 / 1400,
// not 1189 / 1449. The step rounds *down* so there are at least `target` ticks:
// labels suppress any tick near them, and rounding up (SNDK: step 500, three
// ticks, two hidden) left the axis with a single number.
export function niceTicks(min: number, max: number, target: number) {
  if (!(isNum(min) && isNum(max)) || max <= min) return [];
  const rough = (max - min) / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
  const norm = rough / mag;
  const step = (norm >= 5 ? 5 : norm >= 2 ? 2 : 1) * mag;
  const ticks = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-9; t += step) {
    ticks.push(Math.round(t / step) * step);
  }
  return ticks;
}

// ---- cloud ----------------------------------------------------------------

// Split the cloud into contiguous same-colour runs. Returns runs of points
// { k, upper, lower } where k is a (possibly fractional) slot index.
//
// A slot is a gap if upper, lower, or bullish is missing/non-finite. At a
// bullish<->bearish flip between slots i-1 and i, both runs end/start at the
// interpolated crossing of Senkou A and B, so the fills meet instead of leaving
// a one-slot hole. (upper/lower are max/min of A/B; bullish means A >= B.)
export function cloudRuns(cloud: ChartCloud | undefined, totalSlots?: number | null): CloudRun[] {
  const upper = (cloud && cloud.upper) || [], lower = (cloud && cloud.lower) || [];
  const bullish = (cloud && cloud.bullish) || [];
  const len = Math.min(upper.length, lower.length, bullish.length,
    totalSlots == null ? Infinity : totalSlots);
  const runs: CloudRun[] = [];
  let cur: CloudRun | null = null;

  function valid(i: number) { return isNum(upper[i]) && isNum(lower[i]) && typeof bullish[i] === "boolean"; }
  const up = (i: number) => upper[i] as number, lo = (i: number) => lower[i] as number, bull = (i: number) => bullish[i] as boolean;
  function senkouA(i: number): number { return bull(i) ? up(i) : lo(i); }
  function senkouB(i: number): number { return bull(i) ? lo(i) : up(i); }
  function close() { if (cur && cur.points.length >= 2) runs.push(cur); cur = null; }

  for (let i = 0; i < len; i++) {
    if (!valid(i)) { close(); continue; }
    const pt: CloudPoint = { k: i, upper: up(i), lower: lo(i) };
    if (cur === null) {
      cur = { bullish: bull(i), points: [pt] };
      continue;
    }
    if (bull(i) === cur.bullish) { cur.points.push(pt); continue; }

    const d0 = senkouA(i - 1) - senkouB(i - 1), d1 = senkouA(i) - senkouB(i);
    let t = (d0 - d1) === 0 ? 0.5 : d0 / (d0 - d1);
    t = Math.min(1, Math.max(0, t));
    const a = senkouA(i - 1) + t * (senkouA(i) - senkouA(i - 1));
    const cross = { k: i - 1 + t, upper: a, lower: a };
    cur.points.push(cross);
    close();
    cur = { bullish: bull(i), points: [cross, pt] };
  }
  close();
  return runs;
}

// ---- right-edge labels ----------------------------------------------------

// Place labels (each { y, ... }) so no two are closer than minGap and all sit
// inside [minY, maxY]. Forward pass pushes down; if that overflows maxY, a
// backward pass pushes up from the bottom. If there are more labels than fit,
// the gap is compressed evenly rather than letting any label leave the pane.
// Returns new objects with placedY added; input order by anchor y is preserved.
export function layoutLabels<T extends { y: number }>(labels: T[], minY: number, maxY: number, minGap: number): (T & { placedY: number })[] {
  const sorted = labels.slice().sort(function (a, b) { return a.y - b.y; });
  const n = sorted.length;
  if (n === 0) return [];
  const gap = n > 1 ? Math.min(minGap, (maxY - minY) / (n - 1)) : minGap;
  const ys = sorted.map(function (l) { return Math.min(maxY, Math.max(minY, l.y)); });
  for (let i = 1; i < n; i++) ys[i] = Math.max(ys[i], ys[i - 1] + gap);
  if (ys[n - 1] > maxY) {
    ys[n - 1] = maxY;
    for (let j = n - 2; j >= 0; j--) ys[j] = Math.min(ys[j], ys[j + 1] - gap);
  }
  return sorted.map(function (l, idx) {
    return { ...l, placedY: ys[idx] };
  });
}

// ---- markers --------------------------------------------------------------

// Bull = up-pointing triangle below the low; bear = down-pointing above the high.
// Matches LWC (arrowUp/belowBar) and matplotlib ("^"). Clamped into [minY, maxY].
export function markerTriangle(cx: number, barHighY: number, barLowY: number, side: string | undefined, minY: number, maxY: number): number[][] {
  const h = LAYOUT.MARKER_HALF, off = LAYOUT.MARKER_OFFSET;
  const bull = side === "bull";
  let my = bull ? barLowY + off : barHighY - off;
  my = Math.min(maxY - h, Math.max(minY + h, my));
  return bull
    ? [[cx, my - h], [cx - h, my + h - 1], [cx + h, my + h - 1]]
    : [[cx, my + h], [cx - h, my - h + 1], [cx + h, my - h + 1]];
}

// ---- full render ----------------------------------------------------------

export function buildSvg(model: ChartModel, tokens: ChartTokens, layoutOverrides?: Partial<typeof LAYOUT>) {
  const L = { ...LAYOUT, ...(layoutOverrides || {}) };

  const fs = function (n: number) { return String(+(n * L.FONT_SCALE).toFixed(1)); };
  const compact = L.COMPACT === 1, sfx = L.ID_SUFFIX;
  const W = L.W, PAD_L = L.PAD_L, PAD_R = L.PAD_R, PAD_TOP = L.PAD_TOP;
  const PRICE_H = L.PRICE_H, VOL_H = L.VOL_H;
  const H = PAD_TOP + PRICE_H + L.GAP + VOL_H + L.FOOTER_H;
  const priceBottom = PAD_TOP + PRICE_H;
  const volTop = priceBottom + L.GAP, volBottom = volTop + VOL_H;
  const plotRight = W - PAD_R, labelX = plotRight + 6;

  const bars = model.bars || [], dates = model.dates || [];
  const n = bars.length, future = (model.futureDates || []).length;
  const totalSlots = Math.max(1, n + future);
  const slotW = (plotRight - PAD_L) / totalSlots;
  const x = function (k: number) { return PAD_L + k * slotW + slotW / 2; };

  const dom = priceDomain(model);
  const y = function (p: number) { return PAD_TOP + PRICE_H * (1 - (p - dom.min) / (dom.max - dom.min)); };

  let vMax = 0;
  bars.forEach(function (b) { if (isNum(b.v) && b.v > vMax) vMax = b.v; });
  const yVol = function (v: Num) { return vMax > 0 && isNum(v) ? volTop + VOL_H * (1 - v / vMax) : volBottom; };

  const svg: string[] = [];
  svg.push('<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" font-family="IBM Plex Mono, monospace" role="img" aria-label="' +
    esc((model.ticker || "") + " price chart with Ichimoku cloud, moving averages and Fibonacci levels") + '">');
  svg.push('<defs>' +
    '<clipPath id="svg-price-clip' + sfx + '"><rect x="' + PAD_L + '" y="' + PAD_TOP + '" width="' + (plotRight - PAD_L) + '" height="' + PRICE_H + '"/></clipPath>' +
    '<clipPath id="svg-vol-clip' + sfx + '"><rect x="' + PAD_L + '" y="' + volTop + '" width="' + (plotRight - PAD_L) + '" height="' + VOL_H + '"/></clipPath>' +
    '</defs>');
  svg.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + tokens.surface + '"/>');

  // gridlines — line now, number later (after label layout, so numbers yield to labels)
  const ticks = niceTicks(dom.min, dom.max, L.TARGET_TICKS);
  ticks.forEach(function (tp) {
    svg.push('<line x1="' + PAD_L + '" y1="' + fmt(y(tp)) + '" x2="' + plotRight + '" y2="' + fmt(y(tp)) + '" stroke="' + tokens.grid + '" stroke-width="1" stroke-dasharray="2,3"/>');
  });

  if (future > 0) {
    const fx = PAD_L + n * slotW;
    svg.push('<line x1="' + fmt(fx) + '" y1="' + PAD_TOP + '" x2="' + fmt(fx) + '" y2="' + priceBottom + '" stroke="' + tokens.grid + '" stroke-width="1" stroke-dasharray="3,3"/>');
    svg.push('<text x="' + fmt(fx + 4) + '" y="' + (PAD_TOP + 10) + '" font-size="' + fs(8) + '" fill="' + tokens.inkMute + '">projected</text>');
  }

  svg.push('<g clip-path="url(#svg-price-clip' + sfx + ')">');

  cloudRuns(model.cloud, totalSlots).forEach(function (run) {
    const top = run.points.map(function (p, idx) { return (idx ? "L" : "M") + fmt(x(p.k)) + "," + fmt(y(p.upper)); }).join(" ");
    const bot = run.points.slice().reverse().map(function (p) { return "L" + fmt(x(p.k)) + "," + fmt(y(p.lower)); }).join(" ");
    const fill = run.bullish ? tokens.bull : tokens.bear;
    svg.push('<path data-role="cloud" d="' + top + " " + bot + ' Z" fill="' + fill + '" fill-opacity="0.14" stroke="' + fill + '" stroke-opacity="0.4" stroke-width="0.6"/>');
  });

  const bodyW = slotW * L.CANDLE_BODY_RATIO;
  const volRects: string[] = [];
  bars.forEach(function (b, i) {
    if (!(isNum(b.o) && isNum(b.h) && isNum(b.l) && isNum(b.c))) return;
    const up = b.c >= b.o, color = up ? tokens.bull : tokens.bear;
    const cx = x(i), bx = cx - bodyW / 2;
    svg.push('<line x1="' + fmt(cx) + '" y1="' + fmt(y(b.h)) + '" x2="' + fmt(cx) + '" y2="' + fmt(y(b.l)) + '" stroke="' + color + '" stroke-width="1"/>');
    const top = y(Math.max(b.o, b.c)), bh = Math.max(1, y(Math.min(b.o, b.c)) - top);
    svg.push(up
      ? '<rect x="' + fmt(bx) + '" y="' + fmt(top) + '" width="' + fmt(bodyW) + '" height="' + fmt(bh) + '" fill="' + tokens.surface + '" stroke="' + color + '" stroke-width="1.3"/>'
      : '<rect x="' + fmt(bx) + '" y="' + fmt(top) + '" width="' + fmt(bodyW) + '" height="' + fmt(bh) + '" fill="' + color + '"/>');
    const vy = yVol(b.v);
    volRects.push('<rect x="' + fmt(bx) + '" y="' + fmt(vy) + '" width="' + fmt(bodyW) + '" height="' + fmt(volBottom - vy) + '" fill="' + color + '" fill-opacity="0.55"/>');
  });

  const LINE_STYLE: Record<string, { color: string; dash: string }> = {
    sma200: { color: tokens.violet, dash: "" }, kijun: { color: tokens.aqua, dash: "" },
    sma50: { color: tokens.inkDim, dash: "4,3" }, tenkan: { color: tokens.inkDim, dash: "1,3" }
  };
  const FALLBACK_STYLE = { color: tokens.inkDim, dash: "" };
  const rightLabels: { y: number; text: string; color: string }[] = [];
  (model.lines || []).forEach(function (line) {
    if (!line.defaultVisible) return;
    const style = LINE_STYLE[line.id] || FALLBACK_STYLE;
    const segs: string[] = [];
    let lastVal: number | null = null, prevI: number | null = null;
    const vals = line.values || [];
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (!isNum(v)) continue;
      segs.push((prevI === i - 1 ? "L" : "M") + fmt(x(i)) + "," + fmt(y(v)));
      lastVal = v; prevI = i;
    }
    if (!segs.length || lastVal === null) return;
    svg.push('<path data-role="line" data-id="' + esc(line.id) + '" d="' + segs.join(" ") + '" fill="none" stroke="' + style.color + '" stroke-width="1.6" stroke-dasharray="' + style.dash + '"/>');
    rightLabels.push({ y: y(lastVal), text: compact ? shortLabel(line.label || line.id, lastVal) : (line.label || line.id) + " · " + lastVal.toFixed(2), color: style.color });
  });

  (model.levels || []).filter(function (l): l is ChartLevel & { price: number } { return l.source === "fib" && isNum(l.price); })
    .forEach(function (lv) {
      const ly = y(lv.price);
      svg.push('<line data-role="fib" x1="' + PAD_L + '" y1="' + fmt(ly) + '" x2="' + plotRight + '" y2="' + fmt(ly) + '" stroke="' + tokens.orange + '" stroke-width="' + (lv.strength === "strong" ? 1.2 : 0.7) + '" stroke-dasharray="3,3" stroke-opacity="0.65"/>');
      rightLabels.push({ y: ly, text: compact ? shortLabel(lv.label, lv.price) : lv.label + " · " + lv.price.toFixed(2), color: tokens.orange });
    });

  (model.markers || []).forEach(function (m) {
    const mi = m.i;
    if (typeof mi !== "number") return;
    const b = bars[mi];
    if (!b || mi !== Math.floor(mi) || !isNum(b.h) || !isNum(b.l)) return;
    const color = m.side === "bull" ? tokens.bull : tokens.bear;
    const pts = markerTriangle(x(mi), y(b.h), y(b.l), m.side, PAD_TOP, priceBottom);
    const d = "M" + pts.map(function (p) { return fmt(p[0]) + "," + fmt(p[1]); }).join("L") + "Z";
    svg.push('<path data-role="marker" d="' + d + '" fill="' + (m.experimental ? "none" : color) + '" stroke="' + color + '" stroke-width="1.4"><title>' + esc(m.label || m.kind || "") + '</title></path>');
  });

  // Support / resistance levels (source "sr"): solid, ink colour, so they read apart from the dashed Fibonacci lines.
  (model.levels || []).filter(function (l): l is ChartLevel & { price: number } { return l.source === "sr" && isNum(l.price); })
    .forEach(function (lv) {
      const ly = y(lv.price);
      svg.push('<line data-role="sr" x1="' + PAD_L + '" y1="' + fmt(ly) + '" x2="' + plotRight + '" y2="' + fmt(ly) + '" stroke="' + tokens.ink + '" stroke-width="0.9" stroke-opacity="0.55"/>');
      rightLabels.push({ y: ly, text: compact ? shortLabel(lv.label, lv.price) : lv.label + " · " + lv.price.toFixed(2), color: tokens.ink });
    });

  svg.push('</g>');
  svg.push('<g clip-path="url(#svg-vol-clip' + sfx + ')">' + volRects.join("") + '</g>');

  // right-edge labels: one combined, bounded stagger; leader tick when displaced
  const placed = layoutLabels(rightLabels, PAD_TOP + 4, priceBottom - 2, L.LABEL_MIN_GAP);
  placed.forEach(function (lbl) {
    if (Math.abs(lbl.placedY - lbl.y) > 1.5) {
      svg.push('<path d="M' + plotRight + ',' + fmt(lbl.y) + ' L' + (plotRight + 2) + ',' + fmt(lbl.y) + ' L' + (labelX - 2) + ',' + fmt(lbl.placedY) + '" fill="none" stroke="' + lbl.color + '" stroke-opacity="0.6" stroke-width="0.8"/>');
    }
    svg.push('<text data-role="label" x="' + labelX + '" y="' + fmt(lbl.placedY + 3) + '" font-size="' + fs(8.5) + '" fill="' + lbl.color + '">' + esc(lbl.text) + '</text>');
  });

  ticks.forEach(function (tp) {
    const ty = y(tp);
    if (ty < PAD_TOP + 4 || ty > priceBottom - 2) return;
    const collides = placed.some(function (p) { return Math.abs(p.placedY - ty) < L.LABEL_MIN_GAP; });
    if (!collides) {
      svg.push('<text data-role="tick" x="' + labelX + '" y="' + fmt(ty + 3) + '" font-size="' + fs(9) + '" fill="' + tokens.inkMute + '">' + tp.toFixed(0) + '</text>');
    }
  });

  svg.push('<line x1="' + PAD_L + '" y1="' + volBottom + '" x2="' + plotRight + '" y2="' + volBottom + '" stroke="' + tokens.grid + '"/>');
  const tickEvery = Math.max(1, Math.round(n / (compact ? 4 : 7)));
  for (let ti = 0; ti < n; ti += tickEvery) {
    if (typeof dates[ti] !== "string") continue;
    svg.push('<text x="' + fmt(x(ti)) + '" y="' + (volBottom + 14) + '" font-size="' + fs(8) + '" fill="' + tokens.inkMute + '" text-anchor="middle">' + esc(dates[ti].slice(5)) + '</text>');
  }

  const footer = [model.source, model.feed, String(model.adjustment || "").split(" ")[0], model.codeVersion]
    .filter(function (s) { return s; }).join(" · ");
  svg.push('<text x="' + PAD_L + '" y="' + (H - 6) + '" font-size="' + fs(8) + '" fill="' + tokens.inkMute + '">' + esc(footer) + '</text>');
  svg.push('</svg>');
  return svg.join("");
}

