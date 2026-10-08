/**
 * Watchlist persistence — Neon-backed (replaces the in-memory Map that wiped
 * every user's watchlist on each deploy/cold start; see lib/db/schema.sql's
 * watchlist_items table, added by the 2026-07-15 audit).
 *
 * Unlike the digest/holdfold caches, this is primary user data, not a cache —
 * so callers propagate errors (503) instead of silently degrading.
 */
import sql from "@/lib/db";
import type { SavedWatchlistList, WatchlistItem } from "@/lib/portfolio";

export async function getWatchlist(userId: string): Promise<WatchlistItem[]> {
  const rows = await sql`
    SELECT ticker, added_at
    FROM watchlist_items
    WHERE user_id = ${userId}
    ORDER BY added_at ASC
  `;
  return rows.map((r) => ({
    ticker: r.ticker as string,
    addedAt: new Date(r.added_at as string).toISOString(),
  }));
}

export async function addToWatchlist(
  userId: string,
  ticker: string,
): Promise<WatchlistItem | "exists"> {
  const existing = await sql`
    SELECT 1 FROM watchlist_items WHERE user_id = ${userId} AND ticker = ${ticker}
  `;
  if (existing.length > 0) return "exists";

  const rows = await sql`
    INSERT INTO watchlist_items (user_id, ticker)
    VALUES (${userId}, ${ticker})
    ON CONFLICT (user_id, ticker) DO NOTHING
    RETURNING added_at
  `;
  if (!rows.length) return "exists";
  return { ticker, addedAt: new Date(rows[0].added_at as string).toISOString() };
}

export async function removeFromWatchlist(userId: string, ticker: string): Promise<void> {
  await sql`DELETE FROM watchlist_items WHERE user_id = ${userId} AND ticker = ${ticker}`;
}

export class WatchlistCapError extends Error {
  constructor() {
    super("watchlist_cap");
  }
}

/** Tickers (of `tickers`) already on the user's list. */
export async function findExistingWatchlistTickers(
  userId: string,
  tickers: readonly string[],
): Promise<Set<string>> {
  if (tickers.length === 0) return new Set();
  const rows = await sql`
    SELECT ticker FROM watchlist_items
    WHERE user_id = ${userId} AND ticker = ANY(${tickers as string[]}::text[])
  `;
  return new Set(rows.map((r) => r.ticker as string));
}

export async function countWatchlist(userId: string): Promise<number> {
  const rows = await sql`SELECT count(*)::int AS n FROM watchlist_items WHERE user_id = ${userId}`;
  return rows[0].n as number;
}

/**
 * Bulk insert. A per-user advisory lock statement runs first in the same
 * transaction; the insert is its own READ COMMITTED statement, so its cap
 * subquery sees any import that held the lock before it. The cap counts only
 * distinct supplied tickers not already present, and is all-or-nothing: if it
 * fails, nothing is inserted and WatchlistCapError is thrown. An all-conflict
 * call is a successful no-op. Returns only the tickers actually inserted.
 */
export async function addManyToWatchlist(
  userId: string,
  tickers: readonly string[],
  cap: number,
): Promise<string[]> {
  if (tickers.length === 0) return [];
  const list = tickers as string[];
  const [, result] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtext(${"watchlist:" + userId}))`,
    sql`
      WITH fresh AS (
        SELECT DISTINCT t FROM unnest(${list}::text[]) AS t
        WHERE NOT EXISTS (
          SELECT 1 FROM watchlist_items WHERE user_id = ${userId} AND ticker = t
        )
      ),
      cap AS (
        SELECT (SELECT count(*) FROM watchlist_items WHERE user_id = ${userId})
             + (SELECT count(*) FROM fresh) <= ${cap} AS ok
      ),
      ins AS (
        INSERT INTO watchlist_items (user_id, ticker)
        SELECT ${userId}, t FROM fresh WHERE (SELECT ok FROM cap)
        ON CONFLICT (user_id, ticker) DO NOTHING
        RETURNING ticker
      )
      SELECT (SELECT ok FROM cap) AS ok, array(SELECT ticker FROM ins) AS inserted
    `,
  ]);
  const { ok, inserted } = result[0] as { ok: boolean; inserted: string[] };
  if (!ok) throw new WatchlistCapError();
  return inserted;
}

export class SavedListCapError extends Error {
  constructor() {
    super("saved_list_cap");
  }
}

export async function getSavedLists(userId: string): Promise<SavedWatchlistList[]> {
  const rows = await sql`
    SELECT id, name, tickers, updated_at
    FROM watchlist_lists
    WHERE user_id = ${userId}
    ORDER BY updated_at DESC
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name as string,
    tickers: r.tickers as string[],
    updatedAt: new Date(r.updated_at as string).toISOString(),
  }));
}

/**
 * Save (or overwrite, when the name already exists) a named list. A brand-new
 * name past `maxLists` throws SavedListCapError; overwriting is always allowed.
 */
export async function saveNamedList(
  userId: string,
  name: string,
  tickers: readonly string[],
  maxLists: number,
): Promise<void> {
  const rows = await sql`
    INSERT INTO watchlist_lists (user_id, name, tickers)
    SELECT ${userId}, ${name}, ${tickers as string[]}::text[]
    WHERE EXISTS (SELECT 1 FROM watchlist_lists WHERE user_id = ${userId} AND name = ${name})
       OR (SELECT count(*) FROM watchlist_lists WHERE user_id = ${userId}) < ${maxLists}
    ON CONFLICT (user_id, name) DO UPDATE
      SET tickers = EXCLUDED.tickers, updated_at = now()
    RETURNING id
  `;
  if (rows.length === 0) throw new SavedListCapError();
}

export async function deleteSavedList(userId: string, id: number): Promise<boolean> {
  const rows = await sql`
    DELETE FROM watchlist_lists WHERE user_id = ${userId} AND id = ${id} RETURNING id
  `;
  return rows.length > 0;
}
