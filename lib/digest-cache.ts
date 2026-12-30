import { adaptLiveSignals, type DigestPayload } from "@/lib/digest";
import {
  getLatestDigest,
  getLatestDigestAnyAge,
  getUserDigest,
  saveDigest,
  saveUserDigest,
} from "@/lib/digest-cache-db";

export const globalDigestCache: { digest: DigestPayload | null; pushedAt: number } = {
  digest: null,
  pushedAt: 0,
};

const FETCH_TIMEOUT_MS = 8_000;

// Per-user cache: Neon is the durable store (survives serverless cold starts —
// the #1 launch blocker); this Map is an in-process L1 in front of it. 15 min TTL
// matches signal freshness.
const USER_CACHE_TTL_MS = 15 * 60 * 1000;
const userCache = new Map<string, { digest: DigestPayload; expiresAt: number }>();

// Global cache freshness window before a live fetch is attempted.
const GLOBAL_CACHE_TTL_MS = 60 * 60 * 1000;

// Step 4's stale Neon row, remembered in-process so the degraded path doesn't
// re-read the full payload on every request. Digests are pushed only from local
// scripts, so past the 15 min Neon window every signals page load, digest API
// call and Nu AI message used to land here. Only a populated row is kept
// (never an empty digest, a miss or a failed read), and it is always served
// marked degraded. Steps 2 and 3 run before it whenever this request gets past
// the L1 caches above, so the memo itself never hides a fresh row; kept under
// the 15 min Neon window so a newer stale row can't stay hidden for long.
const DEGRADED_MEMO_TTL_MS = 5 * 60 * 1000;
export const degradedDigestMemo: { digest: DigestPayload | null; expiresAt: number } = {
  digest: null,
  expiresAt: 0,
};

/**
 * A digest is only worth serving from a cache or as last-good when it carries
 * cards. An empty digest never counts: a warm empty copy must not hide older
 * populated data, and a degraded response must never be an empty card list.
 */
function hasCards(digest: DigestPayload | null | undefined): digest is DigestPayload {
  return !!digest && Array.isArray(digest.signals) && digest.signals.length > 0;
}

async function lastKnownDurableDigest(): Promise<DigestPayload | null> {
  if (hasCards(degradedDigestMemo.digest) && degradedDigestMemo.expiresAt > Date.now()) {
    return degradedDigestMemo.digest;
  }
  // getLatestDigestAnyAge already skips empty rows in SQL; hasCards is the guard
  // for anything else it could return.
  const digest = await getLatestDigestAnyAge();
  if (!hasCards(digest)) return null;
  degradedDigestMemo.digest = digest;
  degradedDigestMemo.expiresAt = Date.now() + DEGRADED_MEMO_TTL_MS;
  return digest;
}

/** Marks a last-good digest for the UI: degraded, and every card flagged stale. */
function asDegraded(digest: DigestPayload): DigestPayload & { degraded: true } {
  return {
    ...digest,
    degraded: true,
    signals: digest.signals.map((signal) => ({ ...signal, isStale: true })),
  };
}

async function fetchLiveSignals(): Promise<unknown> {
  const mcpUrl = process.env.MCP_BACKEND_URL;
  if (!mcpUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // GET /signals is public on the GCP3 backend — no auth header needed.
    const res = await fetch(`${mcpUrl}/signals`, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Single source of truth for the signals-digest fallback chain, shared by
 * the /api/signals/digest route and the server-rendered signals page — both
 * previously had their own copy, and the page's copy skipped every caching
 * layer, hitting the live backend on every page load.
 *
 * Order: per-user cache (fresh, with cards) -> global cache (fresh, with cards)
 * -> live fetch (caches on success) -> last-good with cards (in-memory, then the
 * newest populated durable Neon row, which survives cold starts) marked degraded
 * with every card flagged stale -> null. Empty cache entries are misses, so they
 * never short-circuit the live fetch or the last-good recovery.
 */
export async function getOrFetchDigest(
  userId: string | null | undefined,
): Promise<(DigestPayload & { degraded?: boolean }) | null> {
  // 1. Per-user: L1 in-memory, then durable Neon (survives cold starts).
  if (userId) {
    const cached = userCache.get(userId);
    if (cached && cached.expiresAt > Date.now() && hasCards(cached.digest)) {
      return cached.digest;
    }
    const dbResult = await getUserDigest(userId);
    if (dbResult && hasCards(dbResult.digest)) {
      userCache.set(userId, { digest: dbResult.digest, expiresAt: dbResult.expiresAt.getTime() });
      return dbResult.digest;
    }
  }

  // 2. Global: L1 in-memory, then durable Neon.
  if (
    hasCards(globalDigestCache.digest) &&
    Date.now() - globalDigestCache.pushedAt < GLOBAL_CACHE_TTL_MS
  ) {
    return globalDigestCache.digest;
  }
  const dbGlobal = await getLatestDigest();
  if (hasCards(dbGlobal)) {
    globalDigestCache.digest = dbGlobal;
    globalDigestCache.pushedAt = Date.now();
    return dbGlobal;
  }

  // 3. Live fetch — persist to both L1 and Neon on success.
  const raw = await fetchLiveSignals();
  if (raw) {
    try {
      const digest = adaptLiveSignals(raw);
      if (userId) {
        const expiresAt = new Date(Date.now() + USER_CACHE_TTL_MS);
        userCache.set(userId, { digest, expiresAt: expiresAt.getTime() });
        await saveUserDigest(userId, digest, expiresAt);
      } else {
        // No user context (internal caller) — warm both L1 and durable cache.
        globalDigestCache.digest = digest;
        globalDigestCache.pushedAt = Date.now();
        await saveDigest(digest);
      }
      return digest;
    } catch {
      // Falls through to the degraded stale-cache path below.
    }
  }

  // 4. Graceful degradation: last-known populated global, however stale. The
  // in-memory copy is empty after a cold start, so fall through to the newest
  // populated durable row. Nothing populated means no digest: callers report
  // signals as unavailable rather than serving an empty degraded card list.
  const lastKnown = hasCards(globalDigestCache.digest)
    ? globalDigestCache.digest
    : await lastKnownDurableDigest();
  return lastKnown ? asDegraded(lastKnown) : null;
}
