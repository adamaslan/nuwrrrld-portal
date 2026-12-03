import type { ChartLevel, ChartLine, ChartMarker, ChartModel, Num } from "./signal-chart";
import { SNDK_SAMPLE, type SignalChartSample } from "./signal-chart-sample";

/**
 * One chart model per signal family, built from the same sample bars.
 *
 * The five families are the ones the signals engine votes by
 * (signals-app `scoring/families.py`): trend, momentum, mean_reversion,
 * volume_flow, structure. Each model draws only what that family looks at, so
 * the page shows the renderer handling every overlay type: cloud, lines,
 * level lines, event markers and the volume pane.
 *
 * Indicator maths here is a plain demonstration on the sample bars. It is not
 * the production engine, and the page says so.
 */

export type SignalFamilyId = "trend" | "momentum" | "mean_reversion" | "volume_flow" | "structure";

export interface SignalGroupChart {
  id: SignalFamilyId;
  title: string;
  /** Signal categories the engine maps to this family. */
  categories: string;
  /** What the chart draws. */
  draws: string;
  model: ChartModel;
  /** Number of event markers drawn, for the evidence table. */
  eventCount: number;
}

type Series = number[];

function sma(values: Series, n: number): Num[] {
  return values.map((_, i) => {
    if (i < n - 1) return null;
    let sum = 0;
    for (let j = i - n + 1; j <= i; j++) sum += values[j];
    return sum / n;
  });
}

function ema(values: Series, n: number): Num[] {
  const k = 2 / (n + 1);
  const out: Num[] = [];
  let prev: number | null = null;
  values.forEach((v, i) => {
    if (i < n - 1) { out.push(null); return; }
    prev = prev === null ? values.slice(0, n).reduce((a, b) => a + b, 0) / n : v * k + prev * (1 - k);
    out.push(prev);
  });
  return out;
}

function stdev(values: Series, n: number): Num[] {
  const mean = sma(values, n);
  return values.map((_, i) => {
    const m = mean[i];
    if (m === null || m === undefined) return null;
    let sq = 0;
    for (let j = i - n + 1; j <= i; j++) sq += (values[j] - m) ** 2;
    return Math.sqrt(sq / n);
  });
}

/** Wilder RSI. Null until `n` changes exist. */
function rsi(closes: Series, n: number): Num[] {
  const out: Num[] = closes.map(() => null);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = Math.max(0, d), l = Math.max(0, -d);
    if (i <= n) {
      gain += g; loss += l;
      if (i === n) { gain /= n; loss /= n; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); }
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

/** Index i where `a` crosses `b` upward (dir 1) or downward (dir -1) between i-1 and i. */
function crosses(a: Num[], b: (Num | number)[], dir: 1 | -1): number[] {
  const hits: number[] = [];
  for (let i = 1; i < a.length; i++) {
    const a0 = a[i - 1], a1 = a[i], b0 = b[i - 1], b1 = b[i];
    if (typeof a0 !== "number" || typeof a1 !== "number" || typeof b0 !== "number" || typeof b1 !== "number") continue;
    if (dir === 1 && a0 <= b0 && a1 > b1) hits.push(i);
    if (dir === -1 && a0 >= b0 && a1 < b1) hits.push(i);
  }
  return hits;
}

function baseModel(s: SignalChartSample): ChartModel {
  return {
    ticker: s.ticker,
    dates: s.dates,
    futureDates: [],
    bars: s.bars.map(([o, h, l, c, v]) => ({ o, h, l, c, v })),
    source: s.source,
    feed: s.feed,
    adjustment: "split-only",
    codeVersion: `sample ${s.asOf}`,
  };
}

function line(id: string, label: string, values: Num[]): ChartLine {
  return { id, label, values, defaultVisible: true };
}

function markers(idx: number[], side: "bull" | "bear", label: string): ChartMarker[] {
  return idx.map((i) => ({ i, side, label }));
}

function trend(s: SignalChartSample): SignalGroupChart {
  const m = baseModel(s);
  m.futureDates = s.futureDates;
  m.cloud = s.cloud;
  m.lines = [
    line("sma200", "SMA 200", s.trendLines.sma200),
    line("kijun", "Kijun", s.trendLines.kijun),
    line("tenkan", "Tenkan", s.trendLines.tenkan),
  ];
  m.markers = s.tkMarkers.map((k) => ({ i: k.i, side: k.side, label: k.label, experimental: true }));
  return { id: "trend", title: "Trend", categories: "MA cross, MA trend, trend, ADX, Ichimoku", draws: "Ichimoku cloud with its projected twist, SMA 200, Kijun, Tenkan, TK cross markers", model: m, eventCount: m.markers.length };
}

function momentum(s: SignalChartSample): SignalGroupChart {
  const m = baseModel(s);
  const closes = s.bars.map((b) => b[3]);
  const fast = ema(closes, 12), slow = ema(closes, 26);
  const macd: Num[] = closes.map((_, i) => (typeof fast[i] === "number" && typeof slow[i] === "number" ? (fast[i] as number) - (slow[i] as number) : null));
  const macdSignal = (() => {
    const first = macd.findIndex((v) => typeof v === "number");
    const out: Num[] = closes.map(() => null);
    if (first < 0) return out;
    const tail = ema(macd.slice(first) as number[], 9);
    tail.forEach((v, i) => { out[first + i] = v; });
    return out;
  })();
  const r = rsi(closes, 14);
  const rsiUp = crosses(r, closes.map(() => 30), 1);
  const rsiDown = crosses(r, closes.map(() => 70), -1);
  const macdUp = crosses(macd, macdSignal, 1);
  const macdDown = crosses(macd, macdSignal, -1);
  m.lines = [line("ema12", "EMA 12", fast), line("ema26", "EMA 26", slow)];
  m.markers = [
    ...markers(rsiUp, "bull", "RSI 14 crossed up through 30"),
    ...markers(rsiDown, "bear", "RSI 14 crossed down through 70"),
    ...markers(macdUp, "bull", "MACD crossed above signal"),
    ...markers(macdDown, "bear", "MACD crossed below signal"),
  ];
  return { id: "momentum", title: "Momentum", categories: "RSI, MACD, stochastic, price action", draws: "EMA 12 and 26, markers where RSI 14 leaves oversold or overbought and where MACD crosses its signal line", model: m, eventCount: m.markers.length };
}

function meanReversion(s: SignalChartSample): SignalGroupChart {
  const m = baseModel(s);
  const closes = s.bars.map((b) => b[3]);
  const mid = sma(closes, 20), sd = stdev(closes, 20);
  const upper = mid.map((v, i) => (typeof v === "number" && typeof sd[i] === "number" ? v + 2 * (sd[i] as number) : null));
  const lower = mid.map((v, i) => (typeof v === "number" && typeof sd[i] === "number" ? v - 2 * (sd[i] as number) : null));
  m.lines = [line("bbUpper", "BB upper", upper), line("bbMid", "BB mid", mid), line("bbLower", "BB lower", lower)];
  // An event, not a state: only the first close outside a band counts.
  const below: number[] = [], above: number[] = [];
  closes.forEach((c, i) => {
    const lo = lower[i], hi = upper[i], pl = lower[i - 1], ph = upper[i - 1], pc = closes[i - 1];
    if (typeof lo === "number" && c < lo && !(typeof pl === "number" && pc < pl)) below.push(i);
    if (typeof hi === "number" && c > hi && !(typeof ph === "number" && pc > ph)) above.push(i);
  });
  m.markers = [...markers(below, "bull", "Close below lower band"), ...markers(above, "bear", "Close above upper band")];
  return { id: "mean_reversion", title: "Mean reversion", categories: "MA distance, Bollinger, band breakout", draws: "Bollinger bands (20, 2) and a marker on the first close outside either band", model: m, eventCount: m.markers.length };
}

function volumeFlow(s: SignalChartSample): SignalGroupChart {
  const m = baseModel(s);
  const vols = s.bars.map((b) => b[4]);
  const avg = sma(vols, 20);
  // Chaikin money flow over 20 sessions.
  const mfv = s.bars.map(([, h, l, c, v]) => (h === l ? 0 : (((c - l) - (h - c)) / (h - l)) * v));
  const cmf: Num[] = s.bars.map((_, i) => {
    if (i < 19) return null;
    let a = 0, b = 0;
    for (let j = i - 19; j <= i; j++) { a += mfv[j]; b += vols[j]; }
    return b === 0 ? null : a / b;
  });
  const bull: number[] = [], bear: number[] = [];
  vols.forEach((v, i) => {
    const a = avg[i - 1], f = cmf[i];
    if (typeof a !== "number" || typeof f !== "number" || v < 1.5 * a) return;
    (f > 0 ? bull : bear).push(i);
  });
  m.lines = [];
  m.markers = [...markers(bull, "bull", "Volume spike, money flow positive"), ...markers(bear, "bear", "Volume spike, money flow negative")];
  return { id: "volume_flow", title: "Volume flow", categories: "Volume, OBV, CMF", draws: "Volume pane, with a marker on each session above 1.5x its 20-session average, direction from 20-session Chaikin money flow", model: m, eventCount: m.markers.length };
}

/** Confirmed swing highs and lows: a bar that is the extreme of `w` bars either side. */
function swings(bars: SignalChartSample["bars"], w: number): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let i = w; i < bars.length - w; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - w; j <= i + w; j++) {
      if (bars[j][1] > bars[i][1]) isHigh = false;
      if (bars[j][2] < bars[i][2]) isLow = false;
    }
    if (isHigh) highs.push(bars[i][1]);
    if (isLow) lows.push(bars[i][2]);
  }
  return { highs, lows };
}

function structure(s: SignalChartSample): SignalGroupChart {
  const m = baseModel(s);
  const last = s.bars[s.bars.length - 1][3];
  const { highs, lows } = swings(s.bars, 4);
  const nearest = (xs: number[], above: boolean) =>
    xs
      .filter((p) => (above ? p > last : p < last))
      .sort((a, b) => Math.abs(a - last) - Math.abs(b - last))
      .filter((p, i, arr) => arr.findIndex((q) => Math.abs(q - p) / p < 0.01) === i)
      .slice(0, 2);
  const sr: ChartLevel[] = [
    ...nearest(highs, true).map((price, i) => ({ price, label: `Resistance ${i + 1}`, source: "sr", strength: "medium" })),
    ...nearest(lows, false).map((price, i) => ({ price, label: `Support ${i + 1}`, source: "sr", strength: "medium" })),
  ];
  m.levels = [...s.fib.map((f) => ({ ...f, source: "fib" })), ...sr];
  m.lines = [];
  m.markers = [];
  return { id: "structure", title: "Structure", categories: "Support and resistance, range, Fibonacci", draws: "Fibonacci 0.382 to 1.618 levels and the two nearest confirmed swing resistances and supports", model: m, eventCount: m.levels.length };
}

export function buildSignalGroupCharts(sample: SignalChartSample = SNDK_SAMPLE): SignalGroupChart[] {
  return [trend(sample), momentum(sample), meanReversion(sample), volumeFlow(sample), structure(sample)];
}
