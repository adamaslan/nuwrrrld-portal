import type { DigestPayload } from "@/lib/digest";
import sql from "@/lib/db";

const CACHE_TTL_MINUTES = 15;

// How many newest rows to scan for a populated digest. An empty newest row (a run
// that produced no signals) must not hide an older populated one.
const DIGEST_SCAN_ROWS = 10;

/**
 * The newest stored digest that has signals. Falls back to the newest row when
 * none has any, so an all-empty history still serves what it has.
 */
function newestPopulated(rows: Array<{ payload: unknown }>): DigestPayload | null {
  if (!rows.length) return null;
  const populated = rows.find(r => {
    const signals = (r.payload as DigestPayload | null)?.signals;
    return Array.isArray(signals) && signals.length > 0;
  });
  return ((populated ?? rows[0]).payload as DigestPayload) ?? null;
}

export async function getLatestDigest(): Promise<DigestPayload | null> {
  try {
    const rows = await sql`
      SELECT payload, generated_at
      FROM signal_digest_cache
      WHERE generated_at > now() - (${CACHE_TTL_MINUTES} || ' minutes')::interval
      ORDER BY generated_at DESC
      LIMIT ${DIGEST_SCAN_ROWS}
    `;
    return newestPopulated(rows as Array<{ payload: unknown }>);
  } catch {
    return null;
  }
}

/**
 * Newest global digest regardless of age. Used only as the last-resort degraded
 * fallback: unlike getLatestDigest (15 min TTL) this survives a cold start while the
 * live backend is down. Callers must mark the result degraded.
 */
export async function getLatestDigestAnyAge(): Promise<DigestPayload | null> {
  try {
    const rows = await sql`
      SELECT payload
      FROM signal_digest_cache
      ORDER BY generated_at DESC
      LIMIT ${DIGEST_SCAN_ROWS}
    `;
    return newestPopulated(rows as Array<{ payload: unknown }>);
  } catch {
    return null;
  }
}

export async function saveDigest(digest: DigestPayload): Promise<void> {
  try {
    await sql`
      INSERT INTO signal_digest_cache (period_label, payload, generated_at)
      VALUES (${digest.periodLabel}, ${JSON.stringify(digest)}, ${digest.generatedAt})
    `;
  } catch {
    // non-fatal — in-memory cache still works
  }
}

// ── Per-user digest cache (durable replacement for the in-memory userCache Map) ──
// Every function is try/catch → null/no-op: if the DB is unreachable or the table
// hasn't been migrated yet, callers fall back to their in-memory L1. Safe to deploy
// before `npm run db:migrate` has run.

export async function getUserDigest(
  userId: string,
): Promise<{ digest: DigestPayload; expiresAt: Date } | null> {
  try {
    const rows = await sql`
      SELECT payload, expires_at
      FROM user_digest_cache
      WHERE user_id = ${userId} AND expires_at > now()
      LIMIT 1
    `;
    if (!rows.length) return null;
    return { digest: rows[0].payload as DigestPayload, expiresAt: new Date(rows[0].expires_at) };
  } catch {
    return null;
  }
}

export async function saveUserDigest(
  userId: string,
  digest: DigestPayload,
  expiresAt: Date,
): Promise<void> {
  try {
    await sql`
      INSERT INTO user_digest_cache (user_id, payload, expires_at)
      VALUES (${userId}, ${JSON.stringify(digest)}, ${expiresAt.toISOString()})
      ON CONFLICT (user_id)
      DO UPDATE SET payload = excluded.payload, expires_at = excluded.expires_at
    `;
  } catch {
    // non-fatal — in-memory L1 still works
  }
}
