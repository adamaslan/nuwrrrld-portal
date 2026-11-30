/**
 * app-verify-db — one read-only pass over Neon producing the AppSnapshot that
 * lib/app-verify.ts evaluates. Each query is isolated: a failing table reads as
 * null (→ a "fail" check) instead of taking the whole verification down, since
 * a verifier that 500s on the first broken table can't report the others.
 */
import sql from "@/lib/db";
import type { AppSnapshot } from "@/lib/app-verify";

const PIPELINE_LOOKBACK_DAYS = 14;

function iso(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function isoDate(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function safe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[app-verify] ${label} query failed: ${err instanceof Error ? err.message : String(err)}`);
    return fallback;
  }
}

export async function readAppSnapshot(): Promise<AppSnapshot> {
  const [cards, live, pre, digest, paper, grounding, runs] = await Promise.all([
    safe("cards", async () => {
      const r = await sql`
        SELECT
          (SELECT COUNT(*) FROM ticker_universe WHERE active)  AS universe,
          (SELECT COUNT(DISTINCT ticker) FROM ticker_cards)    AS card_tickers,
          (SELECT MAX(bar_date) FROM ticker_cards)             AS latest
      `;
      return r[0] ?? {};
    }, {} as Record<string, unknown>),
    safe("live_prices", async () => {
      const r = await sql`SELECT MAX(updated_at) AS latest, COUNT(*) AS n FROM live_prices`;
      return r[0] ?? {};
    }, {} as Record<string, unknown>),
    safe("precomputed_ai", async () => {
      const r = await sql`SELECT MAX(generated_at) AS latest, COUNT(*) AS n FROM precomputed_ai`;
      return r[0] ?? {};
    }, {} as Record<string, unknown>),
    safe("signal_digest_cache", async () => {
      const r = await sql`SELECT MAX(generated_at) AS latest FROM signal_digest_cache`;
      return r[0] ?? {};
    }, {} as Record<string, unknown>),
    safe("paper_runs", async () => {
      const r = await sql`
        SELECT started_at AS latest, status FROM paper_runs ORDER BY started_at DESC LIMIT 1
      `;
      return r[0] ?? {};
    }, {} as Record<string, unknown>),
    safe("grounding_pack", async () => {
      const r = await sql`SELECT COUNT(*) AS n FROM grounding_pack`;
      return r[0] ?? {};
    }, {} as Record<string, unknown>),
    safe("pipeline_run_log", async () => {
      const r = await sql`
        SELECT pipeline, MAX(run_at) AS latest FROM pipeline_run_log
        WHERE run_at > now() - make_interval(days => ${PIPELINE_LOOKBACK_DAYS})
        GROUP BY pipeline
      `;
      return r as Record<string, unknown>[];
    }, [] as Record<string, unknown>[]),
  ]);

  const pipelineRuns: Record<string, string> = {};
  for (const row of runs) {
    const at = iso(row.latest);
    if (typeof row.pipeline === "string" && at) pipelineRuns[row.pipeline] = at;
  }

  return {
    activeUniverse: num(cards.universe),
    cardTickers: num(cards.card_tickers),
    cardsLatestBarDate: isoDate(cards.latest),
    livePricesLatest: iso(live.latest),
    livePricesCount: num(live.n),
    precomputedLatest: iso(pre.latest),
    precomputedCount: num(pre.n),
    digestLatest: iso(digest.latest),
    paperLatest: iso(paper.latest),
    paperLatestStatus: typeof paper.status === "string" ? paper.status : null,
    groundingPackCount: num(grounding.n),
    pipelineRuns,
  };
}
