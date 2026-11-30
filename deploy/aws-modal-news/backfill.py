"""Phase N1 history backfill (docs/fin-api-and-4th-aws-modal-pipeline.md §10.2).

The eight stages (B0-B7) as Modal functions, registered on the same `app` as
modal_app.py's live jobs (imported here, then this module is imported back
into modal_app.py so `modal deploy deploy/aws-modal-news/modal_app.py` picks
up both). Pure logic is backfill_core.py; this file is I/O and orchestration,
same split as news_core.py/news_io.py for the live jobs.

**Reuse, not reimplementation, wherever the live job is already generic
enough:**
  - B4 (score) calls the live `news_score_articles` directly in a loop —
    `_score()`'s query finds any unscored article regardless of
    `ingest_mode`, so backfilled articles are scored by the exact same
    lexicon+FinBERT+ensemble code path as live ones, with zero duplication.
  - B5 (aggregate) calls the live `news_aggregate(session=..., force=True)`
    directly, once per historical trading session — that function already
    accepts an arbitrary `session` and a `force` flag to bypass the
    "already exists" skip.
  - B6 (label) and B7 (metrics) are NOT reused as-is: the live
    `news_label_outcomes`/`news_accuracy_eval` don't assign `split` or slice
    by it (§10.2.7's fit/embargo/holdout is backfill-only), so this file has
    its own labeling and metrics functions that write those columns. Both
    still call the shared `news_core.label_outcome()` / `compute_slice_metrics()`
    pure functions the live jobs use — only the I/O shape differs.

**What this file does NOT do**: run itself. Every function here is invoked
by hand via `run_stage` (see this file's own `main()`) or from a future
scheduled orchestrator — nothing here carries a `schedule=`. Per the design
doc's own principles, the backfill runs in explicit off-hours windows that a
human (or a future scheduler, built separately) decides to open, not on a
cron this file adds unilaterally.
"""

from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import os
import subprocess
from datetime import date, datetime, timedelta, timezone

import modal

import backfill_core as bfc
import news_core as nc
from modal_app import (
    app,
    aws_secret,
    db_secret,
    image,
    market_secret,
    news_aggregate,
    news_score_articles,
    raw_volume,
)

LOCAL_SOURCES_BACKFILL = ("backfill_core", "backfill")

# This module's functions share modal_app's `image`, which already has
# httpx/boto3/asyncpg and already packages news_core/news_io; it does not
# need FinBERT (B4 delegates to the live news_score_articles, which runs in
# its own ml_image). `backfill` itself is added so the container can import
# this module's own functions when Modal rehydrates them remotely.
backfill_image = image.add_local_python_source(*LOCAL_SOURCES_BACKFILL)

RAW_NEWS_ROOT = "/raw/news"
NEWS_PAGE_LIMIT = 50
STORY_WINDOW_HOURS = nc.STORY_WINDOW_HOURS
B2_PART_SIZE = 5_000  # §10.2.4 row B2: "a part file every 5,000 articles"
LEXICON_VERSION = "lm-subset-v1"  # matches modal_app.py's live scoring model_id for lexicon_lm_v1


def _git_sha() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True, timeout=2).strip()
    except Exception:  # noqa: BLE001 - informational only, never block a run on this
        return "unknown"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def _record_shard(conn, run_id, stage, shard, status, **fields) -> None:
    detail = fields.pop("detail", {})
    await conn.execute(
        """
        INSERT INTO news_backfill_shards (run_id, stage, shard, status, attempts, rows_in, rows_out,
            checksum, detail, error, heartbeat_at, updated_at)
        VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8::jsonb,$9,now(),now())
        ON CONFLICT (run_id, stage, shard) DO UPDATE SET
            status = EXCLUDED.status, attempts = news_backfill_shards.attempts + 1,
            rows_in = EXCLUDED.rows_in, rows_out = EXCLUDED.rows_out, checksum = EXCLUDED.checksum,
            detail = EXCLUDED.detail, error = EXCLUDED.error, heartbeat_at = now(), updated_at = now()
        """,
        run_id, stage, shard, status,
        fields.get("rows_in"), fields.get("rows_out"), fields.get("checksum"),
        json.dumps(detail, default=str), fields.get("error"),
    )


# ── Run lifecycle ────────────────────────────────────────────────────────────


@app.function(image=backfill_image, secrets=[db_secret], timeout=60)
def backfill_start(window_start: str, window_end: str, run_id: str | None = None) -> dict:
    """Create a news_backfill_runs row. Returns the run_id (generated if omitted)."""
    return asyncio.run(_start(window_start, window_end, run_id))


async def _start(window_start_s, window_end_s, run_id) -> dict:
    import news_io as io

    run_id = run_id or f"bf-{date.today().isoformat()}-{_git_sha()}"
    conn = await io.connect()
    try:
        await conn.execute(
            """
            INSERT INTO news_backfill_runs
                (run_id, window_start, window_end, git_sha, scorer_version, finbert_revision,
                 lexicon_version, params, status)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'running')
            ON CONFLICT (run_id) DO NOTHING
            """,
            run_id, window_start_s, window_end_s, _git_sha(), nc.SCORER_VERSION,
            "ProsusAI/finbert", LEXICON_VERSION,
            json.dumps({"window_start": window_start_s, "window_end": window_end_s}),
        )
        return {"run_id": run_id, "window_start": window_start_s, "window_end": window_end_s}
    finally:
        await conn.close()


# ── B0: census (dry run, no Neon writes beyond its own shard row) ──────────


@app.function(image=backfill_image, secrets=[market_secret, aws_secret, db_secret], timeout=900)
def backfill_census(run_id: str, window_start: str, window_end: str, census_sample: int | None = None) -> dict:
    """§10.2.4 row B0: count total + universe-matched articles, project storage/request
    cost, decide go/no-go. Writes nothing except its own `news_backfill_shards` row.

    `census_sample`, if given, counts only the first N month-shards and
    extrapolates (§10.2.5's `--census-sample 3` escape hatch for a slow
    night) — the result says so explicitly rather than silently passing off
    a sample as the full count.
    """
    return asyncio.run(_census(run_id, window_start, window_end, census_sample))


async def _census(run_id, window_start_s, window_end_s, census_sample) -> dict:
    import news_io as io

    store = io.DynamoStore()
    conn = await io.connect()
    try:
        universe = await io.load_universe(conn)
        by_normalized = {io.normalize_from_alpaca(t): t for t in universe}

        window_start = date.fromisoformat(window_start_s)
        window_end = date.fromisoformat(window_end_s)
        shards = bfc.month_shards(window_start, window_end)
        sampled_shards = shards[:census_sample] if census_sample else shards

        total = 0
        matched = 0
        unmatched_symbol_counts: dict[str, int] = {}
        for shard in sampled_shards:
            shard_start, shard_end = bfc.shard_bounds(shard, window_start, window_end)
            start_dt = datetime(shard_start.year, shard_start.month, shard_start.day, tzinfo=timezone.utc)
            end_dt = datetime(shard_end.year, shard_end.month, shard_end.day, tzinfo=timezone.utc) + timedelta(days=1)
            articles, _, truncated = io.fetch_news_window(store, start_dt, end_dt, max_pages=2000)
            total += len(articles)
            for article in articles:
                symbols = article.get("symbols", [])
                tickers = [by_normalized[io.normalize_from_alpaca(s)] for s in symbols
                           if io.normalize_from_alpaca(s) in by_normalized]
                if tickers:
                    matched += 1
                else:
                    for s in symbols:
                        unmatched_symbol_counts[s] = unmatched_symbol_counts.get(s, 0) + 1

        scale = len(shards) / len(sampled_shards) if sampled_shards else 1.0
        total_scaled = round(total * scale)
        matched_scaled = round(matched * scale)
        top_unmatched = max(unmatched_symbol_counts.values(), default=0)

        neon_headroom_env = os.environ.get("NEON_PLAN_LIMIT_BYTES")
        current_size = await conn.fetchval("SELECT pg_database_size(current_database())")
        headroom = (int(neon_headroom_env) - current_size) if neon_headroom_env else None

        projection = bfc.project_census(total_scaled, matched_scaled, top_unmatched, headroom)
        go, reasons = bfc.go_no_go(projection)

        detail = {
            "shards_total": len(shards), "shards_sampled": len(sampled_shards),
            "sampled": bool(census_sample), "current_neon_bytes": current_size,
            "neon_headroom_bytes": headroom,
            "projection": projection.__dict__, "go": go, "reasons": reasons,
        }
        await _record_shard(conn, run_id, "B0", "all", "done", rows_in=total_scaled, rows_out=matched_scaled, detail=detail)
        return {"run_id": run_id, "go": go, "reasons": reasons, **detail}
    finally:
        await conn.close()


# ── B1: SIP daily bars (universe + the benchmark) ───────────────────────────


@app.function(image=backfill_image, secrets=[market_secret, aws_secret, db_secret], timeout=1800)
def backfill_sip_bars(run_id: str, window_start: str, window_end: str) -> dict:
    """§10.2.4 row B1: fetch feed='sip' daily bars for the whole universe plus SPY,
    and write them alongside the existing feed='iex' rows (additive; PK includes feed)."""
    return asyncio.run(_sip_bars(run_id, window_start, window_end))


async def _sip_bars(run_id, window_start_s, window_end_s) -> dict:
    import news_io as io

    store = io.DynamoStore()
    conn = await io.connect()
    try:
        universe = sorted(await io.load_universe(conn))
        tickers = sorted(set(universe) | {"SPY"})  # always include the benchmark, even if inactive
        bars = io.fetch_daily_bars(store, tickers, window_start_s, window_end_s, feed="sip")

        rows = []
        for ticker, series in bars.items():
            for bar in series:
                rows.append((
                    ticker, bar["t"][:10], bar["o"], bar["h"], bar["l"], bar["c"],
                    bar["v"], "sip", "split", "alpaca",
                ))
        if rows:
            await conn.executemany(
                """INSERT INTO daily_bars (ticker, bar_date, open, high, low, close, volume, feed, adjustment, source)
                   VALUES ($1,$2::date,$3,$4,$5,$6,$7,$8,$9,$10)
                   ON CONFLICT (ticker, feed, bar_date) DO NOTHING""",
                rows,
            )
        checksum = bfc.checksum(f"{t}:{b['t'][:10]}" for t, series in bars.items() for b in series)
        detail = {"tickers_requested": len(tickers), "tickers_returned": len(bars)}
        await _record_shard(conn, run_id, "B1", "all", "done", rows_in=len(tickers), rows_out=len(rows),
                             checksum=checksum, detail=detail)
        return {"run_id": run_id, "bars_written": len(rows), **detail}
    finally:
        await conn.close()


# ── B2: raw news archive (per month, resumable) ─────────────────────────────


@app.function(image=backfill_image, secrets=[market_secret, aws_secret, db_secret],
              volumes={"/raw": raw_volume}, timeout=3600)
def backfill_raw_news(run_id: str, shard: str, window_start: str, window_end: str) -> dict:
    """§10.2.4 row B2: one month's Alpaca news, written once to the Volume as
    gzip JSONL parts of B2_PART_SIZE articles each, plus a manifest. Resumes
    from the checkpointed cursor in news_backfill_shards on a second run —
    never relies on `page_token` surviving a restart."""
    return asyncio.run(_raw_news(run_id, shard, window_start, window_end))


async def _raw_news(run_id, shard, window_start_s, window_end_s) -> dict:
    import news_io as io

    store = io.DynamoStore()
    conn = await io.connect()
    try:
        existing = await conn.fetchrow(
            "SELECT cursor_created_at, status FROM news_backfill_shards WHERE run_id=$1 AND stage='B2' AND shard=$2",
            run_id, shard,
        )
        if existing and existing["status"] == "done":
            return {"run_id": run_id, "shard": shard, "skipped": "already done"}

        window_start, window_end = (date.fromisoformat(window_start_s), date.fromisoformat(window_end_s))
        shard_start, shard_end = bfc.shard_bounds(shard, window_start, window_end)
        start_dt = (
            existing["cursor_created_at"] if existing and existing["cursor_created_at"]
            else datetime(shard_start.year, shard_start.month, shard_start.day, tzinfo=timezone.utc)
        )
        end_dt = datetime(shard_end.year, shard_end.month, shard_end.day, tzinfo=timezone.utc) + timedelta(days=1)

        shard_dir = f"{RAW_NEWS_ROOT}/{shard}"
        os.makedirs(shard_dir, exist_ok=True)
        manifest_path = f"{shard_dir}/manifest.json"
        manifest = {"parts": [], "article_ids": []}
        if os.path.exists(manifest_path):
            with open(manifest_path) as f:
                manifest = json.load(f)

        all_articles: list[dict] = []
        token = None
        cursor = start_dt
        truncated = True
        while truncated:
            articles, token, truncated = io.fetch_news_window(store, cursor, end_dt, token, max_pages=50)
            all_articles.extend(articles)
            if articles:
                cursor = io.parse_iso(articles[-1]["created_at"])
            if not truncated:
                break

        seen_ids = set(manifest["article_ids"])
        fresh = [a for a in all_articles if a["id"] not in seen_ids]
        part_index = len(manifest["parts"])
        for start in range(0, len(fresh), B2_PART_SIZE):
            part = fresh[start:start + B2_PART_SIZE]
            if not part:
                continue
            part_path = f"{shard_dir}/part-{part_index:04d}.jsonl.gz"
            with gzip.open(part_path, "wt", encoding="utf-8") as f:
                for article in part:
                    f.write(json.dumps(article) + "\n")
            part_hash = hashlib.sha256(json.dumps(part, sort_keys=True).encode()).hexdigest()
            manifest["parts"].append({"path": part_path, "count": len(part), "sha256": part_hash})
            manifest["article_ids"].extend(a["id"] for a in part)
            part_index += 1

        with open(manifest_path, "w") as f:
            json.dump(manifest, f)
        raw_volume.commit()

        newest_created_at = max((io.parse_iso(a["created_at"]) for a in all_articles), default=None)
        checksum = bfc.checksum(manifest["article_ids"])
        detail = {"fresh_articles": len(fresh), "total_articles_in_manifest": len(manifest["article_ids"])}
        await _record_shard(
            conn, run_id, "B2", shard, "done",
            rows_in=len(all_articles), rows_out=len(fresh), checksum=checksum, detail=detail,
        )
        if newest_created_at:
            await conn.execute(
                """UPDATE news_backfill_shards SET cursor_created_at=$1 WHERE run_id=$2 AND stage='B2' AND shard=$3""",
                newest_created_at, run_id, shard,
            )
        return {"run_id": run_id, "shard": shard, **detail}
    finally:
        await conn.close()


# ── B3: load + cluster from the raw archive (month order matters) ──────────


@app.function(image=backfill_image, secrets=[db_secret], volumes={"/raw": raw_volume}, timeout=1800)
def backfill_load_cluster(run_id: str, shard: str) -> dict:
    """§10.2.4 row B3: parse one month's raw archive into news_articles/news_article_symbols,
    ingest_mode='backfill'. Must run in chronological shard order — SimHash clustering is
    seeded from the previous month's last 48h, same as the live ingest's _load_story_refs()."""
    return asyncio.run(_load_cluster(run_id, shard))


async def _load_cluster(run_id, shard) -> dict:
    import news_io as io

    conn = await io.connect()
    try:
        universe = await io.load_universe(conn)
        by_normalized = {io.normalize_from_alpaca(t): t for t in universe}

        shard_dir = f"{RAW_NEWS_ROOT}/{shard}"
        manifest_path = f"{shard_dir}/manifest.json"
        if not os.path.exists(manifest_path):
            return {"run_id": run_id, "shard": shard, "error": "no raw archive for this shard — run backfill_raw_news first"}
        with open(manifest_path) as f:
            manifest = json.load(f)

        articles = []
        for part in manifest["parts"]:
            with gzip.open(part["path"], "rt", encoding="utf-8") as f:
                for line in f:
                    articles.append(json.loads(line))
        articles.sort(key=lambda a: a["created_at"])

        matched = []
        for article in articles:
            tickers = sorted({by_normalized[io.normalize_from_alpaca(s)] for s in article.get("symbols", [])
                              if io.normalize_from_alpaca(s) in by_normalized})
            if tickers:
                matched.append((article, tickers))
        if not matched:
            await _record_shard(conn, run_id, "B3", shard, "done", rows_in=len(articles), rows_out=0)
            return {"run_id": run_id, "shard": shard, "matched": 0}

        earliest = min(io.parse_iso(a["created_at"]) for a, _ in matched) - timedelta(hours=STORY_WINDOW_HOURS)
        refs = await _load_story_refs(conn, sorted({t for _, ts in matched for t in ts}), earliest)

        article_rows, symbol_rows = [], []
        for article, tickers in matched:
            created = io.parse_iso(article["created_at"])
            headline = article.get("headline") or ""
            symbols = article.get("symbols", [])
            simhash = nc.simhash64(nc.normalize_headline(headline, symbols))
            article_rows.append((
                int(article["id"]), article.get("source") or "unknown", article.get("author"), headline,
                nc.truncate_summary(article.get("summary")), article.get("url"), created,
                io.parse_iso(article.get("updated_at") or article["created_at"]), simhash, run_id,
            ))
            for ticker in tickers:
                story_id, novelty, first_at = nc.assign_story(simhash, created, refs[ticker])
                refs[ticker].append(nc.StoryRef(story_id, simhash, created, first_at))
                symbol_rows.append((
                    int(article["id"]), ticker, len(symbols),
                    nc.relevance(len(symbols), ticker, headline, universe[ticker]["name"]),
                    story_id, novelty,
                ))

        async with conn.transaction():
            await conn.executemany(
                """INSERT INTO news_articles (article_id, source, author, headline, summary, url,
                       created_at, updated_at, simhash, ingest_mode, backfill_run_id)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'backfill',$10)
                   ON CONFLICT (article_id) DO NOTHING""",
                article_rows,
            )
            await conn.executemany(
                """INSERT INTO news_article_symbols (article_id, ticker, symbols_count, relevance, story_id, novelty)
                   VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (article_id, ticker) DO NOTHING""",
                symbol_rows,
            )

        checksum = bfc.checksum(a[0] for a in article_rows)
        detail = {"total_in_archive": len(articles), "universe_matched": len(matched)}
        await _record_shard(conn, run_id, "B3", shard, "done", rows_in=len(articles), rows_out=len(matched),
                             checksum=checksum, detail=detail)
        return {"run_id": run_id, "shard": shard, **detail}
    finally:
        await conn.close()


async def _load_story_refs(conn, tickers, since):
    """Identical to modal_app.py's live _load_story_refs — duplicated rather than
    imported to avoid a second circular import; both read the same table the same way."""
    from collections import defaultdict

    rows = await conn.fetch(
        """SELECT s.ticker, s.story_id, a.simhash, a.created_at,
                  MIN(a.created_at) OVER (PARTITION BY s.ticker, s.story_id) AS first_at
             FROM news_article_symbols s JOIN news_articles a USING (article_id)
            WHERE s.ticker = ANY($1) AND a.created_at > $2""",
        tickers, since,
    )
    refs = defaultdict(list)
    for r in rows:
        refs[r["ticker"]].append(nc.StoryRef(r["story_id"], r["simhash"], r["created_at"], r["first_at"]))
    return refs


# ── B4: score (delegates to the live job) ───────────────────────────────────


@app.function(image=backfill_image, secrets=[db_secret], timeout=3600)
def backfill_score(run_id: str, max_rounds: int = 200) -> dict:
    """§10.2.4 row B4: lexicon + FinBERT over every unscored backfilled article.

    Deliberately NOT its own scoring implementation — calls the live
    `news_score_articles` (no article_ids, so it finds the full unscored
    backlog regardless of ingest_mode) in a loop until a round scores 0 or
    `max_rounds` is hit, since each call caps at SCORE_BACKLOG_LIMIT. This is
    the one stage with no new scoring logic at all: see this file's module
    docstring for why.
    """
    total = 0
    rounds = 0
    for _ in range(max_rounds):
        result = news_score_articles.local()
        scored = result.get("scored", 0)
        total += scored
        rounds += 1
        if scored == 0:
            break
    return {"run_id": run_id, "rounds": rounds, "total_scored": total}


# ── B5: aggregate (delegates to the live job, per historical session) ──────


@app.function(image=backfill_image, secrets=[market_secret, db_secret, aws_secret], timeout=3600)
def backfill_aggregate(run_id: str, window_start: str, window_end: str) -> dict:
    """§10.2.4 row B5: per-ticker news_score for every trading session in the
    window. Trading sessions are read from daily_bars (feed='sip', ticker=SPY)
    written by B1 — that is the backfill's own source of truth for "which
    days actually traded," rather than adding an exchange-calendar dependency.
    Delegates every session to the live `news_aggregate(session=d, force=True)`.
    """
    return asyncio.run(_backfill_aggregate(run_id, window_start, window_end))


async def _backfill_aggregate(run_id, window_start_s, window_end_s) -> dict:
    import news_io as io

    conn = await io.connect()
    try:
        sessions = [r["bar_date"] for r in await conn.fetch(
            "SELECT bar_date FROM daily_bars WHERE ticker='SPY' AND feed='sip' AND bar_date BETWEEN $1 AND $2 ORDER BY bar_date",
            date.fromisoformat(window_start_s), date.fromisoformat(window_end_s),
        )]
    finally:
        await conn.close()

    if not sessions:
        return {"run_id": run_id, "error": "no SPY SIP sessions found — run backfill_sip_bars first"}

    aggregated = 0
    for session in sessions:
        result = news_aggregate.local(session=session.isoformat(), preview=False, force=True)
        if "tickers" in result:
            aggregated += 1

    conn = await io.connect()
    try:
        checksum = bfc.checksum(s.isoformat() for s in sessions)
        await _record_shard(conn, run_id, "B5", "all", "done", rows_in=len(sessions), rows_out=aggregated,
                             checksum=checksum, detail={"sessions": len(sessions)})
    finally:
        await conn.close()
    return {"run_id": run_id, "sessions": len(sessions), "aggregated": aggregated}


# ── B6: label (own implementation — adds split/bar_feed/exit_bar_date) ─────


@app.function(image=backfill_image, secrets=[db_secret], timeout=1800)
def backfill_label(run_id: str, window_start: str, window_end: str) -> dict:
    """§10.2.4 row B6: label every backfilled news_ticker_scores row against
    SIP closes vs SPY, with a §10.2.7 chronological fit/embargo/holdout split.

    This does NOT reuse the live `news_label_outcomes`: that function writes
    no `split`, and §10.2.7's holdout discipline is specifically a backfill
    concept (a live run has no "later 40%" — every live session is, by
    definition, in the future of everything that came before it). Both share
    `news_core.label_outcome()` for the actual return/hit arithmetic.
    """
    return asyncio.run(_backfill_label(run_id, window_start, window_end))


async def _backfill_label(run_id, window_start_s, window_end_s) -> dict:
    import news_io as io

    conn = await io.connect()
    try:
        sessions = [r["bar_date"] for r in await conn.fetch(
            "SELECT bar_date FROM daily_bars WHERE ticker='SPY' AND feed='sip' AND bar_date BETWEEN $1 AND $2 ORDER BY bar_date",
            date.fromisoformat(window_start_s), date.fromisoformat(window_end_s),
        )]
        if not sessions:
            return {"run_id": run_id, "error": "no SPY SIP sessions — run backfill_sip_bars first"}
        splits = bfc.assign_splits(sessions)

        pending = await conn.fetch(
            """SELECT t.ticker, t.session_date, t.scorer_version, t.news_score, h.h AS horizon
                 FROM news_ticker_scores t CROSS JOIN (VALUES (1),(5),(20)) AS h(h)
                WHERE t.ingest_mode = 'backfill' AND t.news_score IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM news_score_outcomes o
                                   WHERE o.ticker=t.ticker AND o.session_date=t.session_date
                                     AND o.scorer_version=t.scorer_version AND o.horizon_days=h.h)"""
        )
        if not pending:
            return {"run_id": run_id, "labeled": 0, "pending": 0}

        tickers = sorted({r["ticker"] for r in pending} | {"SPY"})
        first = min(r["session_date"] for r in pending)
        closes: dict[str, dict] = {}
        for r in await conn.fetch(
            "SELECT ticker, bar_date, close FROM daily_bars WHERE feed='sip' AND ticker=ANY($1) AND bar_date >= $2",
            tickers, first,
        ):
            closes.setdefault(r["ticker"], {})[r["bar_date"]] = r["close"]

        out, immature, no_bars = [], 0, 0
        for r in pending:
            if r["ticker"] not in closes:
                no_bars += 1
                continue
            outcome = nc.label_outcome(
                r["news_score"], closes[r["ticker"]], closes["SPY"], sessions, r["session_date"], r["horizon"]
            )
            if outcome is None:
                immature += 1
                continue
            split = splits.get(r["session_date"], "fit")
            start_idx = sessions.index(r["session_date"])
            exit_bar_date = sessions[start_idx + r["horizon"]] if start_idx + r["horizon"] < len(sessions) else None
            out.append((
                r["ticker"], r["session_date"], r["scorer_version"], outcome.horizon_days, outcome.ret,
                "SPY", outcome.abn_ret, outcome.hit, split, "sip", exit_bar_date,
            ))
        if out:
            await conn.executemany(
                """INSERT INTO news_score_outcomes
                       (ticker, session_date, scorer_version, horizon_days, ret, benchmark, abn_ret, hit,
                        split, bar_feed, exit_bar_date)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING""",
                out,
            )
        checksum = bfc.checksum(f"{o[0]}:{o[1]}:{o[3]}" for o in out)
        detail = {"immature": immature, "no_sip_bars": no_bars, "pending": len(pending)}
        await _record_shard(conn, run_id, "B6", "all", "done", rows_in=len(pending), rows_out=len(out),
                             checksum=checksum, detail=detail)
        return {"run_id": run_id, "labeled": len(out), **detail}
    finally:
        await conn.close()


# ── B7: metrics (fit vs holdout — the backfill's own readout) ──────────────


@app.function(image=backfill_image, secrets=[db_secret], timeout=900)
def backfill_metrics(run_id: str) -> dict:
    """§10.2.4 row B7: the full §7.2 metric set, split fit vs holdout. This is
    the number the owner actually reads to answer "would this have helped":
    IC/hit-rate/decile-spread computed on `fit`, reported on `holdout` — the
    weights were never exposed to the holdout period."""
    return asyncio.run(_backfill_metrics(run_id))


async def _backfill_metrics(run_id) -> dict:
    import news_io as io

    conn = await io.connect()
    try:
        rows = await conn.fetch(
            """SELECT o.session_date, o.horizon_days, o.split, t.news_score, o.abn_ret, o.hit
                 FROM news_score_outcomes o
                 JOIN news_ticker_scores t USING (ticker, session_date, scorer_version)
                WHERE o.split IS NOT NULL"""
        )
        if not rows:
            return {"run_id": run_id, "error": "no split-labeled outcomes yet — run backfill_label first"}

        accuracy_rows = []
        for horizon in nc.HORIZONS:
            for split in ("fit", "holdout"):
                members = [r for r in rows if r["horizon_days"] == horizon and r["split"] == split]
                if not members:
                    continue
                m = nc.compute_slice_metrics(
                    [(r["session_date"], r["news_score"], r["abn_ret"], r["hit"]) for r in members], horizon
                )
                accuracy_rows.append((
                    date.today(), nc.SCORER_VERSION, horizon, len({r["session_date"] for r in members}),
                    "split", split, m.n_obs, m.coverage, m.hit_rate, m.hit_rate_lo, m.hit_rate_hi,
                    m.rank_ic, m.ic_tstat, m.icir, m.decile_spread, m.monotonicity, m.brier, None,
                ))
        if accuracy_rows:
            await conn.executemany(
                """INSERT INTO news_accuracy
                       (computed_on, scorer_version, horizon_days, window_sessions, slice_kind, slice_value,
                        n_obs, coverage, hit_rate, hit_rate_lo, hit_rate_hi, rank_ic, ic_tstat, icir,
                        decile_spread, monotonicity, brier, delta_ic)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
                   ON CONFLICT DO NOTHING""",
                accuracy_rows,
            )
        await _record_shard(conn, run_id, "B7", "all", "done", rows_in=len(rows), rows_out=len(accuracy_rows),
                             detail={"accuracy_rows": len(accuracy_rows)})
        await conn.execute(
            "UPDATE news_backfill_runs SET status='reconciling' WHERE run_id=$1", run_id
        )
        return {"run_id": run_id, "accuracy_rows": len(accuracy_rows),
                "note": "run is 'reconciling', not 'sealed' — §10.2.8's checks are not automated here; "
                        "sealing is a deliberate manual step after reviewing the holdout readout"}
    finally:
        await conn.close()


@app.local_entrypoint()
def run_stage(stage: str, run_id: str = "", window_start: str = "", window_end: str = "", shard: str = ""):
    """modal run deploy/aws-modal-news/modal_app.py::run_stage --stage B0 --run-id bf-... --window-start 2024-09-24 --window-end 2026-10-06
    modal run deploy/aws-modal-news/modal_app.py::run_stage --stage start --window-start ... --window-end ...
    """
    import json as _json

    if stage == "start":
        result = backfill_start.remote(window_start, window_end)
    elif stage == "B0":
        result = backfill_census.remote(run_id, window_start, window_end)
    elif stage == "B1":
        result = backfill_sip_bars.remote(run_id, window_start, window_end)
    elif stage == "B2":
        result = backfill_raw_news.remote(run_id, shard, window_start, window_end)
    elif stage == "B3":
        result = backfill_load_cluster.remote(run_id, shard)
    elif stage == "B4":
        result = backfill_score.remote(run_id)
    elif stage == "B5":
        result = backfill_aggregate.remote(run_id, window_start, window_end)
    elif stage == "B6":
        result = backfill_label.remote(run_id, window_start, window_end)
    elif stage == "B7":
        result = backfill_metrics.remote(run_id)
    else:
        raise SystemExit(f"unknown stage {stage!r}; choose start, B0-B7")
    print(_json.dumps(result, indent=2, default=str))
