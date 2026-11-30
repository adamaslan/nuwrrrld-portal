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

export async function saveVerdict(
  sessionId: string,
  ticker: string | null,
  v: CouncilVerdict,
): Promise<void> {
  if (!sessionId) return;
  try {
    await sql`
      INSERT INTO council_verdicts (session_id, ticker, direction, confidence, horizon, invalidation)
      VALUES (${sessionId}, ${ticker}, ${v.direction}, ${v.confidence}, ${v.horizon}, ${v.invalidation})
    `;
  } catch {
    /* non-fatal */
  }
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

export interface PublicVerdictRecordSummary {
  total: number;
  bullish: number;
  bearish: number;
  neutral: number;
  latestTicker: string | null;
  latestAt: string | null;
}

function normalizeCreatedAt(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const timestamp = String(value);
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(timestamp)) return timestamp;
  return `${timestamp.replace(" ", "T")}Z`;
}

/**
 * A 30-day summary of ticker verdicts already exposed by the public verdict
 * pages. This is a record of calls, not a performance score: the verdict
 * ledger does not store settled outcomes.
 */
export async function recentPublicVerdictRecord(): Promise<PublicVerdictRecordSummary | null> {
  try {
    // Use a timestamp literal accepted by both Postgres and the repo's SQLite
    // backup path; SQLite stores these columns as `YYYY-MM-DD HH:mm:ss` text.
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace("T", " ")
      .replace("Z", "+00:00");
    const [counts, latest] = await Promise.all([
      sql`
        SELECT count(*) AS total,
               sum(CASE WHEN direction = 'bullish' THEN 1 ELSE 0 END) AS bullish,
               sum(CASE WHEN direction = 'bearish' THEN 1 ELSE 0 END) AS bearish,
               sum(CASE WHEN direction = 'neutral' THEN 1 ELSE 0 END) AS neutral
        FROM council_verdicts
        WHERE ticker IS NOT NULL AND ticker <> ''
          AND created_at >= ${since}
          AND direction IN ('bullish', 'bearish', 'neutral')
      `,
      sql`
        SELECT ticker, created_at
        FROM council_verdicts
        WHERE ticker IS NOT NULL AND ticker <> ''
          AND created_at >= ${since}
          AND direction IN ('bullish', 'bearish', 'neutral')
        ORDER BY created_at DESC
        LIMIT 1
      `,
    ]);
    const total = Number(counts[0]?.total ?? 0);
    if (!Number.isFinite(total) || total <= 0) return null;
    return {
      total,
      bullish: Number(counts[0]?.bullish ?? 0),
      bearish: Number(counts[0]?.bearish ?? 0),
      neutral: Number(counts[0]?.neutral ?? 0),
      latestTicker: latest[0]?.ticker ? String(latest[0].ticker) : null,
      latestAt: latest[0]?.created_at
        ? normalizeCreatedAt(latest[0].created_at as Date | string)
        : null,
    };
  } catch {
    return null;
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
