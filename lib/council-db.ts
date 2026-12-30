/**
 * Council persistence — sessions, messages, verdicts, and the daily deliberation
 * quota, backed by the WS1 Neon schema (lib/db/schema.sql).
 *
 * Every function is try/catch guarded: if the DB is unreachable or unmigrated, a
 * deliberation still runs and returns to the user — it just isn't persisted and
 * the quota isn't enforced. Persistence is a durability feature, not a hard
 * dependency of the request path.
 */
import sql from "@/lib/db";
import type { CouncilSeat } from "@/lib/openrouter";
import { getLivePrice } from "@/lib/live-price-db";
import { invalidationLevelImplausible } from "@/lib/council-validate";
import { normalizeTicker } from "@/lib/shared/signal-policy";

export interface CouncilVerdict {
  direction: "bullish" | "bearish" | "neutral" | null;
  confidence: "low" | "medium" | "high" | null;
  horizon: string | null;
  invalidation: string | null;
}

export async function createSession(userId: string, topic: string): Promise<string | null> {
  try {
    // Generated app-side rather than relying on the column's `DEFAULT
    // gen_random_uuid()` — that default is Postgres-only, so anything reading
    // this table through the SQLite backup path (Phase 8 of
    // docs/openrouter-migration-and-db-parity-plan.md) needs the id supplied
    // the same way on both engines.
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO council_sessions (id, user_id, topic)
      VALUES (${id}, ${userId}, ${topic})
    `;
    return id;
  } catch {
    return null;
  }
}

export async function saveMessage(
  sessionId: string,
  msg: {
    seat: CouncilSeat;
    round: number;
    role: "answer" | "critique" | "synthesis";
    model: string;
    content: string;
    latencyMs?: number;
  },
): Promise<void> {
  if (!sessionId) return;
  try {
    await sql`
      INSERT INTO council_messages (session_id, seat, round, role, model, content, latency_ms)
      VALUES (${sessionId}, ${msg.seat}, ${msg.round}, ${msg.role}, ${msg.model},
              ${msg.content}, ${msg.latencyMs ?? null})
    `;
  } catch {
    /* non-fatal */
  }
}

/** Oldest quote trusted to erase a level on save. Covers a holiday weekend. */
const MAX_REFERENCE_PRICE_AGE_MS = 5 * 24 * 60 * 60 * 1000;

export async function saveVerdict(
  sessionId: string,
  ticker: string | null,
  v: CouncilVerdict,
): Promise<void> {
  if (!sessionId) return;
  // A price level far from where the ticker trades is not a real invalidation
  // (homebase docs/nwf-logged-out-review-2026-12-20.md: AAPL "closes below 72").
  // Store NULL rather than publish it. No reference price, or a stale one, means
  // no check: erasing is permanent, and the public page re-checks on read.
  let invalidation = v.invalidation;
  if (ticker && invalidation) {
    const live = await getLivePrice(ticker);
    const fresh = live && Date.now() - Date.parse(live.tradedAt) <= MAX_REFERENCE_PRICE_AGE_MS;
    if (fresh && invalidationLevelImplausible(invalidation, live.price)) {
      console.warn(
        `[council-db] saveVerdict: ${ticker} invalidation level is far from the reference price ${live.price}; storing NULL`,
      );
      invalidation = null;
    }
  }
  try {
    await sql`
      INSERT INTO council_verdicts (session_id, ticker, direction, confidence, horizon, invalidation)
      VALUES (${sessionId}, ${ticker}, ${v.direction}, ${v.confidence}, ${v.horizon}, ${invalidation})
    `;
  } catch (err) {
    // Still non-fatal for the request, but no longer silent: a failed write is
    // why a public verdict page can stay empty.
    console.error(
      `[council-db] saveVerdict failed for ticker=${ticker ?? "none"}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Tickers that have at least one recorded verdict, most recently active first.
 *  Feeds the public sitemap, so it returns [] on any failure rather than throw. */
export async function tickersWithVerdicts(limit = 2000): Promise<string[]> {
  try {
    const rows = await sql`
      SELECT ticker
      FROM (
        SELECT DISTINCT ON (ticker) ticker, direction, created_at
        FROM council_verdicts
        WHERE ticker IS NOT NULL
        ORDER BY ticker, created_at DESC
      ) AS latest
      WHERE direction IN ('bullish', 'bearish', 'neutral')
      ORDER BY created_at DESC
      LIMIT ${limit}
    `;
    return rows.map((r) => r.ticker as string);
  } catch {
    return [];
  }
}

/** The ticker with the most recent valid public verdict, or null. Feeds the
 *  homepage's "Explore a recorded verdict" link so it never points at an empty
 *  page. Never throws (tickersWithVerdicts already returns [] on failure). */
export async function latestPublicVerdictTicker(): Promise<string | null> {
  // Saved tickers are only trimmed and upper-cased; skip any the page rejects.
  const recent = await tickersWithVerdicts(50);
  return recent.find((t) => normalizeTicker(t) !== null) ?? null;
}

/** Recent verdicts for a ticker — fed back into grounding so the council can
 *  confront its own record ("we were bullish here on <date> and were wrong"). */
export async function recentVerdicts(
  ticker: string,
  limit = 3,
): Promise<Array<CouncilVerdict & { createdAt: string }>> {
  try {
    const rows = await sql`
      SELECT direction, confidence, horizon, invalidation, created_at
      FROM council_verdicts
      WHERE ticker = ${ticker}
      ORDER BY created_at DESC
      LIMIT ${limit}
    `;
    return rows.map((r) => ({
      direction: r.direction,
      confidence: r.confidence,
      horizon: r.horizon,
      invalidation: r.invalidation,
      createdAt: (r.created_at as Date | string).toString(),
    }));
  } catch {
    return [];
  }
}

/**
 * Daily deliberation quota (WS2.6). Returns whether the user may run another
 * deliberation today and, if so, records it. Fails OPEN: if the DB is
 * unreachable the user is allowed through (we don't block product on a quota
 * table being down). Returns { allowed, used, limit }.
 */
export async function checkAndBumpQuota(
  userId: string,
  dailyLimit: number,
): Promise<{ allowed: boolean; used: number; limit: number; bumped: boolean }> {
  try {
    const rows = await sql`
      INSERT INTO council_usage (user_id, usage_date, deliberations)
      VALUES (${userId}, CURRENT_DATE, 1)
      ON CONFLICT (user_id, usage_date)
      DO UPDATE SET deliberations = council_usage.deliberations + 1
      RETURNING deliberations
    `;
    const used = (rows[0]?.deliberations as number) ?? 1;
    if (used > dailyLimit) {
      // Over limit — roll the increment back so a blocked attempt doesn't consume quota.
      await decrementUsage(userId);
      return { allowed: false, used: used - 1, limit: dailyLimit, bumped: false };
    }
    return { allowed: true, used, limit: dailyLimit, bumped: true };
  } catch {
    return { allowed: true, used: 0, limit: dailyLimit, bumped: false };
  }
}

async function decrementUsage(userId: string): Promise<void> {
  await sql`
    UPDATE council_usage SET deliberations = deliberations - 1
    WHERE user_id = ${userId} AND usage_date = CURRENT_DATE AND deliberations > 0
  `;
}

/** Give back one deliberation unit for a request that was admitted but then
 *  refused before any model call (e.g. no_grounding). Non-fatal; never
 *  drives the count below zero. Uses CURRENT_DATE like checkAndBumpQuota's
 *  rollback — a refusal straddling midnight may credit the new day by one. */
export async function refundQuota(userId: string): Promise<void> {
  try {
    await decrementUsage(userId);
  } catch {
    /* non-fatal */
  }
}
