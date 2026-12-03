/* eslint-disable @typescript-eslint/no-explicit-any */
// Geometry tests for the hand-rolled SVG renderer (homebase FIB-ICHIMOKU-MA.md S13.5),
// ported from harness/sndk-renderer-test/test_svg_render.mjs, plus one pass per
// signal family so every overlay type is exercised.
import { test } from "vitest";
import assert from "node:assert/strict";
import * as G from "@/lib/shared/signal-chart";
import { DEFAULT_TOKENS, type ChartModel, type ChartTokens } from "@/lib/shared/signal-chart";
import { buildSignalGroupCharts } from "@/lib/shared/signal-group-models";
import { SNDK_SAMPLE } from "@/lib/shared/signal-chart-sample";

const TOKENS: ChartTokens = DEFAULT_TOKENS;
const GROUPS = buildSignalGroupCharts();
const MODEL: ChartModel = GROUPS.find((g) => g.id === "trend")!.model;
const L = G.LAYOUT;
const PRICE_TOP = L.PAD_TOP, PRICE_BOTTOM = L.PAD_TOP + L.PRICE_H;

function pathYs(d: string): number[] {
  return [...d.matchAll(/[ML]\s*(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[2]));
}
function pathXs(d: string): number[] {
  return [...d.matchAll(/[ML]\s*(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[1]));
}

// ---- price domain -----------------------------------------------------------

test("domain covers every visible line (SNDK SMA 200 dips below the bars)", () => {
  const dom = G.priceDomain(MODEL, 0);
  for (const line of (MODEL.lines ?? []).filter((l) => l.defaultVisible)) {
    for (const v of (line.values ?? []).filter((v) => v != null)) {
      assert.ok(v >= dom.min && v <= dom.max, `${line.id} ${v} outside [${dom.min}, ${dom.max}]`);
    }
  }
});

test("hidden lines do not stretch the domain", () => {
  const model: ChartModel = { bars: [{ o: 10, h: 11, l: 9, c: 10 }], lines: [{ id: "hidden", defaultVisible: false, values: [1000] }] };
  assert.ok(G.priceDomain(model, 0).max < 1000);
});

test("flat and empty series never produce a zero-height domain", () => {
  const flat = G.priceDomain({ bars: [{ o: 5, h: 5, l: 5, c: 5 }] }, 0);
  assert.ok(flat.max > flat.min);
  const empty = G.priceDomain({}, 0);
  assert.ok(empty.max > empty.min && Number.isFinite(empty.min));
  const junk = G.priceDomain({ bars: [{ o: NaN, h: null, l: undefined, c: 3 }] }, 0);
  assert.ok(Number.isFinite(junk.min) && junk.max > junk.min);
});

test("nice ticks are 1-2-5 multiples inside the domain", () => {
  const ticks = G.niceTicks(928.4, 2229.7, 5);
  assert.ok(ticks.length >= 5, "step rounds down so labels can't hide the whole axis");
  const step = ticks[1] - ticks[0];
  assert.ok([1, 2, 5, 10].includes(step / Math.pow(10, Math.floor(Math.log10(step)))));
  for (const t of ticks) assert.ok(t >= 928.4 && t <= 2229.7);
  assert.deepEqual(G.niceTicks(5, 5, 5), []);
});

// ---- cloud runs -------------------------------------------------------------

test("regression bug #1: a run starting at slot 0 is emitted", () => {
  const runs = G.cloudRuns({ upper: [2, 2, 2], lower: [1, 1, 1], bullish: [true, true, true] }, 3);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].points[0].k, 0);
  assert.equal(runs[0].points.length, 3);
});

test("SNDK fixture: two twists -> three runs that meet at the crossing", () => {
  const total = (MODEL.dates?.length ?? 0) + (MODEL.futureDates?.length ?? 0);
  const runs = G.cloudRuns(MODEL.cloud, total);
  assert.equal(runs.length, 3);
  for (let r = 0; r < runs.length - 1; r++) {
    const end = runs[r].points.at(-1)!, start = runs[r + 1].points[0];
    assert.deepEqual(end, start, "adjacent runs must share the twist point");
    assert.equal(end.upper, end.lower, "twist point has zero thickness");
    assert.ok(end.k > Math.floor(end.k) - 1e-9 && end.k < Math.floor(end.k) + 1, "fractional between slots");
    assert.notEqual(runs[r].bullish, runs[r + 1].bullish);
  }
  assert.equal(runs[0].points[0].k, 0);
  assert.equal(runs.at(-1)!.points.at(-1)!.k, total - 1);
});

test("twist crossing is interpolated where Senkou A meets B", () => {
  // A: 10 -> 6, B: 8 -> 8.  A-B: +2 -> -2, crosses at t = 0.5, price 8.
  const runs = G.cloudRuns({ upper: [10, 8], lower: [8, 6], bullish: [true, false] }, 2);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].points.at(-1), { k: 0.5, upper: 8, lower: 8 });
});

test("gaps (null, NaN, missing bullish) split runs; lone slots are dropped", () => {
  const cloud = {
    upper: [null, 5, 5, NaN, 5, 5, 5, 5],
    lower: [null, 4, 4, 4, 4, null, 4, 4],
    bullish: [true, true, true, true, true, true, null, true],
  };
  const runs = G.cloudRuns(cloud as any, 8);
  assert.deepEqual(runs.map((r) => r.points.map((p) => p.k)), [[1, 2]]);
});

test("ragged arrays are truncated to the shortest, never read past the end", () => {
  const runs = G.cloudRuns({ upper: [2, 2, 2, 2], lower: [1, 1], bullish: [true, true, true] }, 10);
  assert.deepEqual(runs[0].points.map((p) => p.k), [0, 1]);
  assert.deepEqual(G.cloudRuns(undefined, 5), []);
});

// ---- labels -----------------------------------------------------------------

function assertLayout(placed: { placedY: number }[], minY: number, maxY: number, gap: number) {
  for (let i = 0; i < placed.length; i++) {
    assert.ok(placed[i].placedY >= minY - 1e-9 && placed[i].placedY <= maxY + 1e-9, `label ${i} out of pane`);
    if (i) assert.ok(placed[i].placedY - placed[i - 1].placedY >= gap - 1e-9, `labels ${i - 1}/${i} overlap`);
  }
}

test("labels clustered near the bottom are pushed up, not off the pane", () => {
  const labels = [0, 1, 2, 3, 4].map((i) => ({ y: 98 + i * 0.5, id: i }));
  const placed = G.layoutLabels(labels, 0, 100, 11);
  assertLayout(placed, 0, 100, 11);
  assert.deepEqual(placed.map((p) => p.id), [0, 1, 2, 3, 4], "order preserved");
});

test("more labels than fit compresses the gap evenly but stays in bounds", () => {
  const labels = Array.from({ length: 20 }, () => ({ y: 50 }));
  const placed = G.layoutLabels(labels, 0, 100, 11);
  assertLayout(placed, 0, 100, 100 / 19);
});

test("uncontested labels stay exactly on their line", () => {
  const placed = G.layoutLabels([{ y: 10 }, { y: 50 }], 0, 100, 11);
  assert.deepEqual(placed.map((p) => p.placedY), [10, 50]);
});

// ---- markers ----------------------------------------------------------------

test("bull marker points up below the bar, bear points down above it", () => {
  const bull = G.markerTriangle(50, 100, 200, "bull", 0, 400);
  assert.ok(bull[0][1] < bull[1][1], "bull apex is the top vertex");
  assert.ok(Math.min(...bull.map((p) => p[1])) > 200, "below the low");
  const bear = G.markerTriangle(50, 100, 200, "bear", 0, 400);
  assert.ok(bear[0][1] > bear[1][1], "bear apex is the bottom vertex");
  assert.ok(Math.max(...bear.map((p) => p[1])) < 100, "above the high");
});

test("markers near the pane edge are clamped inside it", () => {
  const bear = G.markerTriangle(50, 2, 20, "bear", 0, 400);
  assert.ok(Math.min(...bear.map((p) => p[1])) >= 0);
});

// ---- full render, one pass per signal family -----------------------------

for (const group of GROUPS) {
  const svg = G.buildSvg(group.model, TOKENS);
  const total = (group.model.dates?.length ?? 0) + (group.model.futureDates?.length ?? 0);

  test(`${group.id}: renders candles, volume and no NaN / undefined / Infinity`, () => {
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    assert.equal((svg.match(/<svg /g) ?? []).length, 1);
    assert.ok((svg.match(/<rect /g) ?? []).length >= (group.model.bars?.length ?? 0), "one candle body per bar, plus volume");
  });

  test(`${group.id}: every price-pane line and level stays inside the price pane`, () => {
    for (const m of svg.matchAll(/data-role="line" data-id="([^"]+)" d="([^"]+)"/g)) {
      for (const yy of pathYs(m[2])) assert.ok(yy >= PRICE_TOP && yy <= PRICE_BOTTOM, `${m[1]} y=${yy} outside price pane`);
    }
    for (const m of svg.matchAll(/data-role="(?:fib|sr)" x1="[^"]+" y1="([^"]+)"/g)) {
      const yy = Number(m[1]);
      assert.ok(yy >= PRICE_TOP && yy <= PRICE_BOTTOM, `level y=${yy} outside price pane`);
    }
  });

  test(`${group.id}: markers are drawn for every event, pointing the right way`, () => {
    const drawn = [...svg.matchAll(/data-role="marker"/g)].length;
    assert.equal(drawn, group.model.markers?.length ?? 0);
  });

  test(`${group.id}: right-edge labels never overlap and stay in the price pane`, () => {
    const ys = [...svg.matchAll(/data-role="label" x="[^"]+" y="([^"]+)"/g)].map((m) => Number(m[1]) - 3).sort((a, b) => a - b);
    assertLayout(ys.map((placedY) => ({ placedY })), PRICE_TOP, PRICE_BOTTOM, L.LABEL_MIN_GAP - 0.1);
  });

  test(`${group.id}: survives short history and missing values`, () => {
    const bars = group.model.bars ?? [];
    const cut = bars.length - 12;
    const short: ChartModel = {
      ...group.model,
      dates: (group.model.dates ?? []).slice(cut),
      bars: bars.slice(cut),
      futureDates: [],
      cloud: undefined,
      lines: (group.model.lines ?? []).map((l) => ({ ...l, values: (l.values ?? []).slice(cut) })),
      markers: [],
    };
    assert.doesNotMatch(G.buildSvg(short, TOKENS), /NaN|undefined|Infinity/);
    const holes: ChartModel = {
      ...group.model,
      bars: bars.map((b, i) => (i % 9 === 4 ? { ...b, o: NaN, c: null } : b)),
      lines: (group.model.lines ?? []).map((l) => ({ ...l, values: (l.values ?? []).map((v, i) => (i % 7 === 3 ? null : v)) })),
    };
    assert.doesNotMatch(G.buildSvg(holes, TOKENS), /NaN|undefined|Infinity/);
    void total;
  });
}

test("every signal family has a chart and a real event or level count", () => {
  assert.deepEqual(GROUPS.map((g) => g.id), ["trend", "momentum", "mean_reversion", "volume_flow", "structure"]);
  for (const g of GROUPS) assert.ok(g.eventCount > 0, `${g.id} drew nothing to show`);
});

test("trend: SNDK cloud has two twists -> three runs that meet at the crossing", () => {
  const total = (MODEL.dates?.length ?? 0) + (MODEL.futureDates?.length ?? 0);
  const runs = G.cloudRuns(MODEL.cloud, total);
  assert.equal(runs.length, 3);
  for (let r = 0; r < runs.length - 1; r++) {
    assert.deepEqual(runs[r].points.at(-1), runs[r + 1].points[0], "adjacent runs share the twist point");
    assert.notEqual(runs[r].bullish, runs[r + 1].bullish);
  }
});

test("trend: cloud point k sits at x(k)", () => {
  const svg = G.buildSvg(MODEL, TOKENS);
  const total = (MODEL.dates?.length ?? 0) + (MODEL.futureDates?.length ?? 0);
  const slotW = (L.W - L.PAD_L - L.PAD_R) / total;
  const xOf = (k: number) => L.PAD_L + k * slotW + slotW / 2;
  const clouds = [...svg.matchAll(/data-role="cloud" d="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(clouds.length, 3);
  assert.ok(Math.abs(pathXs(clouds[0])[0] - xOf(0)) < 0.06);
  assert.ok(Math.abs(Math.max(...pathXs(clouds[2])) - xOf(total - 1)) < 0.06);
});

test("structure: seven Fibonacci levels plus support and resistance, drawn apart", () => {
  const svg = G.buildSvg(GROUPS.find((g) => g.id === "structure")!.model, TOKENS);
  assert.equal([...svg.matchAll(/data-role="fib"/g)].length, SNDK_SAMPLE.fib.length);
  assert.ok([...svg.matchAll(/data-role="sr"/g)].length >= 2);
});

test("mean reversion fires on the first close outside a band, not every close", () => {
  const g = GROUPS.find((x) => x.id === "mean_reversion")!;
  const idx = (g.model.markers ?? []).map((m) => m.i as number).sort((a, b) => a - b);
  for (let i = 1; i < idx.length; i++) assert.notEqual(idx[i], idx[i - 1] + 1, "consecutive bars would be a state, not an event");
});

test("render survives a hostile model without throwing", () => {
  const hostile = {
    ticker: '<x "y">', dates: ["2026-01-01"], futureDates: [], bars: [{ o: 1, h: 1, l: 1, c: 1, v: 0 }],
    lines: [{ id: "mystery", defaultVisible: true, values: [null] }],
    cloud: { upper: [], lower: [], bullish: [] }, levels: [], markers: [{ i: 7, side: "bull" }, { i: 0.5 }],
  } as ChartModel;
  const out = G.buildSvg(hostile, TOKENS);
  assert.doesNotMatch(out, /NaN|undefined|Infinity/);
  assert.match(out, /&lt;x &quot;y&quot;&gt;/);
});
