"""Modal deployment of the 5th ("AWS-Modal") pipeline: Alpaca news ingest and
scoring, accuracy metrics, and the news weight fed into confluence.

Design: docs/fin-api-and-4th-aws-modal-pipeline.md (§5.1 jobs, §6 scoring, §7
accuracy, §8.3 weight governance). Pure logic lives in news_core.py (unit
tested offline), I/O in news_io.py; this file is the Modal wiring.

Jobs (all functions of the `nwf5` app):

    news_ingest          Alpaca news -> Neon, universe-filtered, story-clustered
    news_score_articles  lexicon + FinBERT -> ensemble per article (LLM scorer OFF)
    news_corroborate     Finnhub /company-news cross-check for the top 20 tickers
    news_aggregate       per-ticker point-in-time news_score (final + pre-open preview)
    news_label_outcomes  forward abnormal returns vs SPY from SIP daily bars
    news_accuracy_eval   weekly metrics + weight decision (shadow until the gate passes)
    alpaca_live_poller   IEX snapshots for the live set -> Neon live_prices + DynamoDB

**Four cron schedules, no minute polling, one time budget.** Three market-data
batch starts (`batch_slot_a/b/c`) run on weekdays in America/New_York at the
times of the deploy-time profile: "current" 09:00/13:00/17:00 (the default and
the live schedule) or "wide" 01:00/09:00/17:00 (prepared, never selected by
default). `weekly_accuracy_eval` runs Saturday 10:00 and only computes metrics.
Each batch checks the NYSE trading day, then runs its steps in order under ONE
wall-clock budget (BATCH_BUDGET_SECONDS = 2700) that covers every child, wait
and cancel. The coordinator spawns each child with an absolute deadline, waits
at most that step's window, and cancels the child (terminating its container)
if it overruns; children also stop themselves at their deadline. The result
names every step that failed, timed out, stopped at its deadline, deferred or
never started. The per-minute `tick` is gone.

**The news weight stays 0.** Nothing here changes a card score. The evaluator
only appends rows to `confluence_news_weights`; it keeps `status='shadow'`,
weight 0, until the §8.3 gate passes twice in a row, and nothing reads that
table yet.

**Secrets are purpose-scoped** (see deploy/universe-hydration/modal_app.py):

    nuwrrrld-market    ALPACA_API_KEY, ALPACA_API_SECRET, ...
    nuwrrrld-db        DATABASE_URL (Neon, pooled)
    nuwrrrld-aws       AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, ...
                       scoped to exactly the 6 nwf_* DynamoDB tables
    nuwrrrld-finnhub   FINNHUB_API_KEY (news_corroborate only)

Only the `main` Modal environment exists, so every command omits `--env`.

Deploy:
    modal deploy deploy/aws-modal-news/modal_app.py

Reachability check (read-only, safe anytime):
    modal run deploy/aws-modal-news/modal_app.py::main

Run one job by hand:
    modal run deploy/aws-modal-news/modal_app.py::run --job news_ingest
    modal run deploy/aws-modal-news/modal_app.py::run --job news_aggregate --session 2026-10-08 --preview
"""

import asyncio
import json
import os
import time
from collections import defaultdict
from collections.abc import Mapping
from datetime import date, datetime, timedelta, timezone

import modal

import news_core
from news_io import Deadline

APP_NAME = "nwf5"


def _dispatch_env(environ: Mapping[str, str]) -> dict[str, str]:
    """Require explicit deploy-time opt-in; an unconfigured deployment stays inert.

    NWF5_BATCH_PROFILE picks the schedule ("current" by default, so an unconfigured deploy never moves the
    live times). NWF5_CLOSED_DATES lists unscheduled closures the offline calendar cannot know.
    """
    env = {
        "NWF5_DISPATCH_ENABLED": environ.get("NWF5_DISPATCH_ENABLED", "0"),
        "NEWS_BATCH_SCORING": environ.get("NEWS_BATCH_SCORING", "0"),
        "NWF5_BATCH_PROFILE": environ.get("NWF5_BATCH_PROFILE", news_core.DEFAULT_BATCH_PROFILE),
        "NWF5_CLOSED_DATES": environ.get("NWF5_CLOSED_DATES", ""),
    }
    if env["NWF5_BATCH_PROFILE"] not in news_core.BATCH_PROFILE_CRONS:
        raise ValueError(f"unknown NWF5_BATCH_PROFILE {env['NWF5_BATCH_PROFILE']!r}")
    news_core.closed_dates_from_env(env["NWF5_CLOSED_DATES"])  # a malformed date fails the deploy, not a batch
    return env


DISPATCH_ENV = _dispatch_env(os.environ)
BATCH_PROFILE = DISPATCH_ENV["NWF5_BATCH_PROFILE"]


def _et_cron(expression: str):
    """An America/New_York cron schedule, attached only when dispatch was opted into at deploy time.

    Without the opt-in the scheduled functions are still defined but carry no schedule, so a
    deployment made without NWF5_DISPATCH_ENABLED=1 starts nothing.
    """
    if DISPATCH_ENV["NWF5_DISPATCH_ENABLED"] != "1":
        return None
    return modal.Cron(expression, timezone="America/New_York")


app = modal.App(APP_NAME)

LOCAL_SOURCES = ("news_core", "news_io")

# Lean image for the jobs that never touch a model.
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("httpx~=0.28", "boto3~=1.35", "asyncpg~=0.30")
    .env(DISPATCH_ENV)
    .add_local_python_source(*LOCAL_SOURCES)
)

# FinBERT image: CPU torch only. Weights are cached on the shared nwf4-models Volume
# (HF_HOME) so only the first scoring run downloads them.
ml_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install(
        "httpx~=0.28", "boto3~=1.35", "asyncpg~=0.30", "transformers~=4.46", "torch~=2.5",
        extra_index_url="https://download.pytorch.org/whl/cpu",
    )
    .env({"HF_HOME": "/models/hf"})
    .add_local_python_source(*LOCAL_SOURCES)
)

market_secret = modal.Secret.from_name("nuwrrrld-market")
db_secret = modal.Secret.from_name("nuwrrrld-db")
aws_secret = modal.Secret.from_name("nuwrrrld-aws")
finnhub_secret = modal.Secret.from_name("nuwrrrld-finnhub")

raw_volume = modal.Volume.from_name("nwf4-raw")
models_volume = modal.Volume.from_name("nwf4-models")

# The 5 tables this pipeline owns, with their partition key attribute.
DYNAMO_TABLES = {
    "nwf_seen": "key",
    "nwf_news_cursor": "stream",
    "nwf_llm_cache": "key",
    "nwf_live_prices": "ticker",
    "nwf_job_locks": "lock_key",
}

NEWS_STREAM = "alpaca_news"
INGEST_LOCK_TTL_SECONDS = 240
# Sized for three runs a day, not one every two minutes. The design doc puts arrivals at about 1-3k articles
# a day (docs/fin-api-and-4th-aws-modal-pipeline.md §5); at 150 a run three runs would take 450 a day, and
# ingest reads oldest-first from a cursor, so the backlog would grow without bound. 3 x 1200 covers the top
# of that range. Each page is checked against the deadline, so a slow vendor cannot stretch the run.
INGEST_MAX_PAGES = 30   # x NEWS_PAGE_LIMIT (50) = 1500 raw articles
INGEST_MAX_ARTICLES = 1200
INGEST_DEFAULT_LOOKBACK_HOURS = 6
SCORE_BACKLOG_LIMIT = 800  # about a day of universe-matched articles (~800); a weekend's backlog clears over a few batches
SCORE_BATCH = 16
FINBERT_MODEL_ID = "ProsusAI/finbert"
FINBERT_MAX_CHARS_SUMMARY = 300
CORROBORATE_TOP_N = 20
CORROBORATE_STORY_JACCARD = 0.6
LIVE_SET_CAP = 250
LIVE_POLLER_WRITE_DEADLINE_SECONDS = 40.0
BASELINE_DAYS = 60
LABEL_BENCHMARK = "SPY"
ACCURACY_WINDOWS = (60, 250)
VOLUME_Z_BUCKETS = (("<1", None, 1.0), ("1-2", 1.0, 2.0), (">=2", 2.0, None))

# ── One wall-clock budget for the whole chain (coordinator, every child, every wait) ─────────────────
BATCH_BUDGET_SECONDS = 2700           # owner limit per batch
BATCH_CANCEL_RESERVE_SECONDS = 90     # held back so cancellation lands before the platform timeout
BATCH_STARTUP_ALLOWANCE_SECONDS = 30  # queue and cold start that happen before the coordinator runs
CHILD_EXIT_MARGIN_SECONDS = 10        # a child's own deadline precedes the coordinator's cancel by this
CANCEL_WAIT_SECONDS = 20              # how long the coordinator waits for a cancel request to be acknowledged
WEEKLY_EVAL_BUDGET_SECONDS = 420
# Per-step caps in seconds: a step gets its cap or the time left in the batch, whichever is smaller. They
# sit far below 2700 on purpose, so the CEILING (every step running to its cap) stays inside the monthly
# budget: see cost_model_nwf5.py and tests/test_cost_ceiling.py. Raise them together with the model.
STEP_CAPS = {"ingest": 120, "score": 300, "corroborate": 90, "price_snapshot": 90, "recover_prev_final": 90,
             "preview_aggregate": 90, "final_aggregate": 90, "label": 90, "evaluation": 300}
STEP_MIN_START_SECONDS = 20
CHILD_STATIC_MARGIN_SECONDS = 30      # platform timeout = cap + margin: the last resort for an orphaned child


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _dl(deadline) -> dict:
    """Keyword for a news_io call: the deadline when one is set, nothing for an unbounded manual run."""
    return {} if deadline.epoch is None else {"deadline": deadline}


async def _connect(io, deadline):
    return await (io.connect() if deadline.epoch is None else io.connect(deadline))


def _deadline_summary(stage: str, **extra) -> dict:
    """What a child returns when its deadline passed: honest, and nothing is claimed beyond `extra`."""
    return {"deadline_exceeded": True, "stage": stage, **extra}


async def _bounded(job, deadline_epoch, name: str) -> dict:
    """Run a child coroutine under its absolute deadline.

    Cancelling the coroutine is the hard stop for async waits (DB, gather). Blocking calls cannot be
    cancelled this way, so each of them carries its own bounded timeout, and the coordinator's
    terminate-containers cancel is the last backstop.
    """
    if deadline_epoch is None:
        return await job
    remaining = deadline_epoch - time.time()
    if remaining <= 0:
        job.close()
        return _deadline_summary("not_started", job=name)
    try:
        return await asyncio.wait_for(job, timeout=remaining)
    except asyncio.TimeoutError:
        return _deadline_summary("cancelled_at_deadline", job=name)


def _dispatcher_enabled(value: str | None) -> bool:
    """Keep the replacement scheduler inert until the old app is retired."""
    return value == "1"


# ── smoke ────────────────────────────────────────────────────────────────────


@app.function(
    image=image,
    secrets=[market_secret, db_secret, aws_secret],
    volumes={"/raw": raw_volume, "/models": models_volume},
    timeout=60,
)
def smoke() -> dict:
    """Phase N0: prove Alpaca, DynamoDB and Neon are reachable. Read-only; returns booleans only."""
    import httpx

    result: dict[str, object] = {}
    headers = {
        "APCA-API-KEY-ID": os.environ["ALPACA_API_KEY"],
        "APCA-API-SECRET-KEY": os.environ["ALPACA_API_SECRET"],
    }
    try:
        response = httpx.get("https://paper-api.alpaca.markets/v2/clock", headers=headers, timeout=10.0)
        response.raise_for_status()
        result["alpaca_ok"] = True
        result["alpaca_is_open"] = response.json().get("is_open")
    except httpx.HTTPError as error:
        result["alpaca_ok"] = False
        result["alpaca_error"] = type(error).__name__

    import boto3

    dynamo = boto3.client("dynamodb", region_name=os.environ["AWS_REGION"])
    table_status: dict[str, str] = {}
    for table, pk_attr in DYNAMO_TABLES.items():
        try:
            dynamo.get_item(TableName=table, Key={pk_attr: {"S": "__smoke_check__does-not-exist"}})
            table_status[table] = "reachable"
        except Exception as error:  # noqa: BLE001 - reporting, not handling
            table_status[table] = f"{type(error).__name__}: {error}"
    result["dynamodb_tables"] = table_status
    result["dynamodb_ok"] = all(v == "reachable" for v in table_status.values())

    import asyncpg

    async def _ping() -> bool:
        conn = await asyncpg.connect(os.environ["DATABASE_URL"], statement_cache_size=0)
        try:
            return (await conn.fetchval("SELECT 1")) == 1
        finally:
            await conn.close()

    try:
        result["neon_ok"] = asyncio.run(_ping())
    except Exception as error:  # noqa: BLE001 - reporting, not handling
        result["neon_ok"] = False
        result["neon_error"] = type(error).__name__
    return result


# ── news_ingest ──────────────────────────────────────────────────────────────


@app.function(image=image, secrets=[market_secret, db_secret, aws_secret], scaledown_window=5,
              timeout=STEP_CAPS["ingest"] + CHILD_STATIC_MARGIN_SECONDS)
def news_ingest(batch_scoring: bool = False, deadline_epoch: float | None = None) -> dict:
    """Alpaca news since the cursor -> Neon. Idempotent: Neon ON CONFLICT plus the nwf_seen pre-filter."""
    return asyncio.run(_bounded(_ingest(batch_scoring, deadline_epoch), deadline_epoch, "ingest"))


async def _ingest(batch_scoring: bool = False, deadline_epoch: float | None = None) -> dict:
    import news_core as nc
    import news_io as io

    deadline = Deadline(deadline_epoch)
    store = io.DynamoStore()
    owner = store.acquire_lock("news_ingest", INGEST_LOCK_TTL_SECONDS)
    if owner is None:
        return {"skipped": "another news_ingest run holds the lock"}
    conn = await _connect(io, deadline)
    try:
        universe = await io.load_universe(conn)
        by_normalized = {io.normalize_from_alpaca(t): t for t in universe}
        now = _utcnow()
        cursor = store.get_cursor(NEWS_STREAM) or now - timedelta(hours=INGEST_DEFAULT_LOOKBACK_HOURS)

        fetched: list[dict] = []
        token = None
        budget_stopped = False
        pages = 0
        for _ in range(INGEST_MAX_PAGES):
            if deadline.expired():  # nothing is written and the cursor does not move: the next run refetches
                return _deadline_summary("fetch", pages=pages, new=0)
            try:
                page, token = io.fetch_news_page(store, cursor, token, **_dl(deadline))
            except io.AlpacaBudgetExhausted:
                budget_stopped = True
                break
            pages += 1
            fetched.extend(page)
            if not token or len(fetched) >= INGEST_MAX_ARTICLES:
                break

        matched = []
        for article in fetched:
            tickers = sorted({by_normalized[io.normalize_from_alpaca(s)] for s in article.get("symbols", [])
                              if io.normalize_from_alpaca(s) in by_normalized})
            if tickers:
                matched.append((article, tickers))

        if deadline.expired():
            return _deadline_summary("filter", pages=pages, new=0)
        seen = store.seen_many([f"alpaca#{a['id']}" for a, _ in matched], **_dl(deadline))
        fresh = [(a, t) for a, t in matched if f"alpaca#{a['id']}" not in seen]
        if deadline.expired():
            return _deadline_summary("filter", pages=pages, new=0)

        article_rows, symbol_rows, new_ids = [], [], []
        if fresh:
            earliest = min(io.parse_iso(a["created_at"]) for a, _ in fresh) - timedelta(hours=nc.STORY_WINDOW_HOURS)
            refs = await _load_story_refs(conn, sorted({t for _, ts in fresh for t in ts}), earliest)
            for article, tickers in fresh:
                created = io.parse_iso(article["created_at"])
                headline = article.get("headline") or ""
                symbols = article.get("symbols", [])
                simhash = nc.simhash64(nc.normalize_headline(headline, symbols))
                article_rows.append((
                    int(article["id"]), article.get("source") or "unknown", article.get("author"), headline,
                    nc.truncate_summary(article.get("summary")), article.get("url"), created,
                    io.parse_iso(article.get("updated_at") or article["created_at"]), simhash,
                ))
                new_ids.append(int(article["id"]))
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
                                                  created_at, updated_at, simhash)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (article_id) DO NOTHING""",
                    article_rows,
                )
                await conn.executemany(
                    """INSERT INTO news_article_symbols (article_id, ticker, symbols_count, relevance, story_id, novelty)
                       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (article_id, ticker) DO NOTHING""",
                    symbol_rows,
                )
            store.mark_seen(f"alpaca#{i}" for i in new_ids)

        if fetched:
            store.set_cursor(NEWS_STREAM, max(io.parse_iso(a["created_at"]) for a in fetched))
        if new_ids and not batch_scoring:
            await news_score_articles.spawn.aio(new_ids)

        summary = {"pages": pages, "fetched": len(fetched), "universe_matched": len(matched),
                   "new": len(new_ids), "budget_exhausted": budget_stopped,
                   "more_pending": bool(token) and not budget_stopped}
        await io.log_run(conn, "news-ingest", "degraded" if budget_stopped else "ok", summary, items_total=len(fetched))
        return summary
    finally:
        await conn.close()
        store.release_lock("news_ingest", owner)


async def _load_story_refs(conn, tickers, since):
    import news_core as nc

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


# ── news_score_articles ──────────────────────────────────────────────────────


@app.function(
    image=ml_image, secrets=[db_secret], volumes={"/models": models_volume},
    cpu=2.0, memory=3072, scaledown_window=5, timeout=STEP_CAPS["score"] + CHILD_STATIC_MARGIN_SECONDS,
)
def news_score_articles(article_ids: list[int] | None = None, finalize_batch: bool = False,
                        deadline_epoch: float | None = None) -> dict:
    """Lexicon + FinBERT -> ensemble_v1 per article. The LLM scorer (llm_v1) is OFF by decision.

    Fails closed: if FinBERT can't run, nothing is written and the articles stay
    unscored (and are counted as unscored by news_aggregate) rather than being
    scored by the lexicon alone. At the deadline it writes only the articles FinBERT finished.
    """
    return asyncio.run(_bounded(_score(article_ids, finalize_batch, deadline_epoch), deadline_epoch, "score"))


def _finbert_outputs(texts, deadline=None):
    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    import news_core as nc

    tokenizer = AutoTokenizer.from_pretrained(FINBERT_MODEL_ID, cache_dir="/models/hf")
    model = AutoModelForSequenceClassification.from_pretrained(FINBERT_MODEL_ID, cache_dir="/models/hf")
    model.eval()
    labels = {i: name.lower() for i, name in model.config.id2label.items()}
    outputs = []
    for start in range(0, len(texts), SCORE_BATCH):
        if deadline is not None and deadline.expired():
            break  # a thread cannot be cancelled: stop between chunks and return what is finished
        batch = texts[start : start + SCORE_BATCH]
        encoded = tokenizer(batch, padding=True, truncation=True, max_length=128, return_tensors="pt")
        with torch.no_grad():
            probabilities = torch.softmax(model(**encoded).logits, dim=-1)
        for row in probabilities:
            p = {labels[i]: float(row[i]) for i in range(len(labels))}
            outputs.append(nc.finbert_output(p["positive"], p["negative"], p["neutral"]))
    if deadline is None or not deadline.expired():
        try:
            models_volume.commit()
        except Exception as error:  # noqa: BLE001 - caching the weights is best effort
            print(f"WARNING: could not commit FinBERT weights to the Volume: {type(error).__name__}")
    return outputs


async def _score(article_ids, finalize_batch: bool = False, deadline_epoch: float | None = None) -> dict:
    import news_core as nc
    import news_io as io

    deadline = Deadline(deadline_epoch)
    conn = await _connect(io, deadline)
    try:
        if article_ids:
            rows = await conn.fetch(
                "SELECT article_id, headline, summary FROM news_articles WHERE article_id = ANY($1)", article_ids)
        else:
            rows = await conn.fetch(
                """SELECT article_id, headline, summary FROM news_articles a
                    WHERE NOT EXISTS (SELECT 1 FROM news_article_scores s
                                       WHERE s.article_id = a.article_id AND s.scorer = $1)
                    ORDER BY created_at LIMIT $2""",
                nc.SCORER_VERSION, SCORE_BACKLOG_LIMIT)
        if not rows:
            finalized = await _maybe_finalize_batch_aggregate(conn, nc) if finalize_batch else False
            return {"scored": 0, "final_aggregate_dispatched": finalized}

        lexicon = [nc.lexicon_score(r["headline"], r["summary"]) for r in rows]
        texts = [f"{r['headline']}. {(r['summary'] or '')[:FINBERT_MAX_CHARS_SUMMARY]}".strip() for r in rows]
        if deadline.expired():
            return _deadline_summary("before_inference", scored=0, unscored_remaining=len(rows))
        if deadline.epoch is None:
            finbert = await asyncio.to_thread(_finbert_outputs, texts)  # blocking torch + Volume commit
        else:
            finbert = await asyncio.to_thread(_finbert_outputs, texts, deadline)
        if not finbert:
            return _deadline_summary("inference", scored=0, unscored_remaining=len(rows))

        score_rows = []
        for row, lex, fin in zip(rows, lexicon, finbert):
            ens = nc.ensemble([lex, fin])
            score_rows += [
                (row["article_id"], nc.SCORER_LEXICON, lex.polarity, lex.confidence, lex.event_type, "lm-subset-v1"),
                (row["article_id"], nc.SCORER_FINBERT, fin.polarity, fin.confidence, None, FINBERT_MODEL_ID),
                (row["article_id"], nc.SCORER_VERSION, ens.polarity, ens.confidence, ens.event_type, "ensemble"),
            ]
        await conn.executemany(
            """INSERT INTO news_article_scores (article_id, scorer, polarity, confidence, event_type, model_id)
               VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (article_id, scorer) DO NOTHING""",
            score_rows,
        )
        done = len(finbert)  # zip() above wrote only the articles FinBERT finished
        summary = {"scored": done, "llm": "disabled"}
        if done < len(rows):
            summary.update(deadline_exceeded=True, stage="inference", unscored_remaining=len(rows) - done)
        await io.log_run(conn, "news-score", "degraded" if done < len(rows) else "ok", summary, items_total=done)
        if finalize_batch:
            summary["final_aggregate_dispatched"] = await _maybe_finalize_batch_aggregate(conn, nc)
        return summary
    finally:
        await conn.close()


async def _maybe_finalize_batch_aggregate(conn, nc) -> bool:
    """After a backlog batch, dispatch a deferred final as soon as its session window is fully scored."""
    now = _utcnow().astimezone(nc.NEW_YORK)
    if now.weekday() >= 5 or (now.hour, now.minute) < (16, 5):
        return False
    cutoff = nc.session_cutoff(now.date())
    window_start = cutoff - timedelta(hours=nc.AGGREGATE_WINDOW_HOURS)
    unscored = await conn.fetchval(
        """SELECT COUNT(*) FROM news_articles a
            WHERE a.created_at > $1 AND a.created_at <= $2
              AND NOT EXISTS (SELECT 1 FROM news_article_scores s
                              WHERE s.article_id = a.article_id AND s.scorer = $3)""",
        window_start, cutoff, nc.SCORER_VERSION)
    if unscored:
        return False
    # The aggregate checks trading-day status and is idempotent if an earlier retry already completed.
    await news_aggregate.spawn.aio(None, False, False, True)
    return True


# ── news_corroborate ─────────────────────────────────────────────────────────


@app.function(image=image, secrets=[db_secret, aws_secret, finnhub_secret], scaledown_window=5,
              timeout=STEP_CAPS["corroborate"] + CHILD_STATIC_MARGIN_SECONDS)
def news_corroborate(deadline_epoch: float | None = None) -> dict:
    """Mark Alpaca stories that Finnhub /company-news also carries, for the 20 busiest tickers."""
    return asyncio.run(_bounded(_corroborate(deadline_epoch), deadline_epoch, "corroborate"))


async def _corroborate(deadline_epoch: float | None = None) -> dict:
    import news_core as nc
    import news_io as io

    deadline = Deadline(deadline_epoch)
    conn = await _connect(io, deadline)
    try:
        if not os.environ.get("FINNHUB_API_KEY"):
            summary = {"error": "FINNHUB_API_KEY missing from the environment", "corroborated": 0}
            await io.log_run(conn, "news-corroborate", "fail", summary)
            return summary
        top = await conn.fetch(
            """SELECT s.ticker, COUNT(DISTINCT s.story_id) AS stories
                 FROM news_article_symbols s JOIN news_articles a USING (article_id)
                WHERE a.created_at > now() - interval '24 hours'
                GROUP BY s.ticker ORDER BY stories DESC, s.ticker LIMIT $1""",
            CORROBORATE_TOP_N)
        today = _utcnow().date()
        marked: set[int] = set()
        error = None
        checked = 0
        deadline_hit = False
        for record in top:
            if deadline.expired():
                deadline_hit = True
                break
            ticker = record["ticker"]
            try:
                finnhub_items = io.fetch_finnhub_company_news(
                    io.normalize_to_alpaca(ticker), (today - timedelta(days=1)).isoformat(), today.isoformat(),
                    **_dl(deadline))
            except io.VendorUnavailable as exc:
                error = str(exc)
                break
            finally:
                deadline.sleep(io.FINNHUB_MIN_INTERVAL_SECONDS)  # pacing never outlives the deadline
            checked += 1
            local = await conn.fetch(
                """SELECT a.article_id, a.headline, a.simhash FROM news_articles a
                    JOIN news_article_symbols s USING (article_id)
                   WHERE s.ticker = $1 AND a.created_at > now() - interval '48 hours' AND NOT a.corroborated""",
                ticker)
            normalized = [nc.normalize_headline(item.get("headline", ""), [ticker]) for item in finnhub_items]
            hashes = [nc.simhash64(n) for n in normalized]
            for row in local:
                mine = nc.normalize_headline(row["headline"], [ticker])
                if any(nc.hamming(row["simhash"], h) <= nc.STORY_HAMMING_THRESHOLD
                       or nc.token_jaccard(mine, n) >= CORROBORATE_STORY_JACCARD
                       for h, n in zip(hashes, normalized)):
                    marked.add(row["article_id"])
        if marked:
            await conn.execute("UPDATE news_articles SET corroborated = true WHERE article_id = ANY($1)", sorted(marked))
        summary = {"tickers": len(top), "corroborated": len(marked), "error": error}
        if deadline_hit:
            summary.update(deadline_exceeded=True, stage="company_news", tickers_checked=checked)
        await io.log_run(conn, "news-corroborate", "degraded" if (error or deadline_hit) else "ok", summary,
                         items_total=len(top))
        return summary
    finally:
        await conn.close()


# ── news_aggregate ───────────────────────────────────────────────────────────


@app.function(image=image, secrets=[market_secret, db_secret, aws_secret], scaledown_window=5,
              timeout=max(STEP_CAPS["preview_aggregate"], STEP_CAPS["final_aggregate"],
                          STEP_CAPS["recover_prev_final"]) + CHILD_STATIC_MARGIN_SECONDS)
def news_aggregate(session: str | None = None, preview: bool = False, force: bool = False,
                   batch_scoring: bool = False, deadline_epoch: float | None = None) -> dict:
    """Per-ticker news_score for one session (§6.4). `preview` is the pre-open look: its rows are
    flagged and replaced by the final; the labeler ignores them."""
    return asyncio.run(_bounded(_aggregate(session, preview, force, batch_scoring, deadline_epoch),
                                deadline_epoch, "aggregate"))


async def _aggregate(session_arg, preview, force, batch_scoring: bool = False,
                     deadline_epoch: float | None = None) -> dict:
    import news_core as nc
    import news_io as io

    deadline = Deadline(deadline_epoch)
    store = io.DynamoStore()
    conn = await _connect(io, deadline)
    try:
        now = _utcnow()
        session = date.fromisoformat(session_arg) if session_arg else now.astimezone(nc.NEW_YORK).date()
        if deadline.expired():
            return _deadline_summary("before_read", session=str(session))
        if not session_arg and not io.is_trading_day(store, session, **_dl(deadline)):
            return {"skipped": f"{session} is not a trading day"}
        if not preview and not force:
            done = await conn.fetchval(
                """SELECT 1 FROM news_ticker_scores WHERE session_date = $1 AND scorer_version = $2
                      AND COALESCE(components->>'preview','false') <> 'true' LIMIT 1""",
                session, nc.SCORER_VERSION)
            if done:
                return {"skipped": f"final aggregate for {session} already exists"}

        cutoff = min(now, nc.session_cutoff(session)) if preview else nc.session_cutoff(session)
        window_start = cutoff - timedelta(hours=nc.AGGREGATE_WINDOW_HOURS)
        universe = await io.load_universe(conn)

        rows_sql = """SELECT s.ticker, a.article_id, a.created_at, a.source, a.corroborated,
                              s.relevance, s.novelty, s.story_id, e.polarity, e.confidence, e.event_type
                         FROM news_articles a
                         JOIN news_article_symbols s USING (article_id)
                         JOIN news_article_scores e ON e.article_id = a.article_id AND e.scorer = $3
                        WHERE a.created_at > $1 AND a.created_at <= $2"""
        unscored_sql = """SELECT COUNT(*) FROM news_articles a
                            WHERE a.created_at > $1 AND a.created_at <= $2
                              AND NOT EXISTS (SELECT 1 FROM news_article_scores e
                                              WHERE e.article_id = a.article_id AND e.scorer = $3)"""
        unscored_by_ticker_sql = """SELECT s.ticker, COUNT(DISTINCT a.article_id) AS n FROM news_articles a
                                      JOIN news_article_symbols s USING (article_id)
                                     WHERE a.created_at > $1 AND a.created_at <= $2
                                       AND NOT EXISTS (SELECT 1 FROM news_article_scores e
                                                       WHERE e.article_id = a.article_id AND e.scorer = $3)
                                     GROUP BY s.ticker"""
        per_ticker_unscored: dict = {}
        if batch_scoring:
            # In batch mode, count and scored rows share one snapshot; a final is only written if that
            # same snapshot shows complete scoring.
            async with conn.transaction(isolation="repeatable_read", readonly=True):
                unscored = await conn.fetchval(unscored_sql, window_start, cutoff, nc.SCORER_VERSION)
                if nc.final_deferred_for_unscored(unscored, preview, force, batch_scoring):
                    return {"deferred": f"{unscored} unscored articles in window; final not written, a later batch retries"}
                rows = await conn.fetch(rows_sql, window_start, cutoff, nc.SCORER_VERSION)
                if unscored:
                    per_ticker_unscored = {r["ticker"]: r["n"] for r in await conn.fetch(
                        unscored_by_ticker_sql, window_start, cutoff, nc.SCORER_VERSION)}
        else:
            async with conn.transaction(isolation="repeatable_read", readonly=True):
                rows = await conn.fetch(rows_sql, window_start, cutoff, nc.SCORER_VERSION)
                unscored = await conn.fetchval(unscored_sql, window_start, cutoff, nc.SCORER_VERSION)
                if unscored:
                    per_ticker_unscored = {r["ticker"]: r["n"] for r in await conn.fetch(
                        unscored_by_ticker_sql, window_start, cutoff, nc.SCORER_VERSION)}
        if deadline.expired():
            return _deadline_summary("before_write", session=str(session))

        signals = defaultdict(list)
        for r in rows:
            signals[r["ticker"]].append(nc.ArticleSignal(
                r["article_id"], r["created_at"], r["source"], r["polarity"], r["confidence"], r["relevance"],
                r["novelty"], r["event_type"] or "other", r["story_id"], r["corroborated"]))

        history = await _story_history(conn, cutoff)
        upserts, filled = [], 0
        for ticker in sorted(universe):
            result = nc.aggregate_ticker(signals.get(ticker, []), cutoff)
            z = nc.volume_z(result.stories_24h, history.get(ticker, [])) if result.n_articles else None
            filled += result.news_score is not None
            components = dict(result.components)
            if preview:
                components["preview"] = True
            if per_ticker_unscored.get(ticker):
                components["unscored_articles"] = per_ticker_unscored[ticker]  # this row is built without them
            upserts.append((ticker, session, nc.SCORER_VERSION, cutoff, result.news_score, result.news_state,
                            result.n_articles, result.n_stories, z, result.top_event, result.top_article_id,
                            json.dumps(components), preview))
        # A preview may refresh a preview row but never replace a final row for the same session.
        await conn.executemany(
            """INSERT INTO news_ticker_scores (ticker, session_date, scorer_version, cutoff_at, news_score, news_state,
                                               n_articles, n_stories, volume_z, top_event, top_article_id, components)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
               ON CONFLICT (ticker, session_date, scorer_version) DO UPDATE SET
                 cutoff_at = EXCLUDED.cutoff_at, news_score = EXCLUDED.news_score, news_state = EXCLUDED.news_state,
                 n_articles = EXCLUDED.n_articles, n_stories = EXCLUDED.n_stories, volume_z = EXCLUDED.volume_z,
                 top_event = EXCLUDED.top_event, top_article_id = EXCLUDED.top_article_id,
                 components = EXCLUDED.components, computed_at = now()
               WHERE $13::boolean = false
                  OR COALESCE(news_ticker_scores.components->>'preview', 'false') = 'true'""",
            upserts)
        with_news = sum(1 for ticker in universe if signals.get(ticker))
        summary = {"session": str(session), "preview": preview, "tickers": len(upserts), "scored": filled,
                   "unscored_articles_in_window": unscored, "tickers_with_news": with_news,
                   "tickers_absent": len(upserts) - with_news, "tickers_incomplete": len(per_ticker_unscored)}
        status = "degraded" if unscored else "ok"
        await io.log_run(conn, "news-aggregate", status, summary, items_total=len(upserts),
                         coverage={"expected": len(upserts), "filled": filled}, session=str(session))
        return summary
    finally:
        await conn.close()


async def _story_history(conn, cutoff):
    """Daily distinct-story counts per ticker over the baseline window, zeros included once the archive is old enough."""
    import news_core as nc

    start = cutoff - timedelta(days=BASELINE_DAYS)
    earliest = await conn.fetchval("SELECT MIN(created_at) FROM news_articles")
    if earliest is None:
        return {}
    archive_days = (cutoff.date() - earliest.date()).days
    span = min(BASELINE_DAYS, archive_days)
    if span < nc.MIN_BASELINE_DAYS:
        return {}
    counts = await conn.fetch(
        """SELECT s.ticker, (a.created_at AT TIME ZONE 'America/New_York')::date AS d, COUNT(DISTINCT s.story_id) AS c
             FROM news_article_symbols s JOIN news_articles a USING (article_id)
            WHERE a.created_at > $1 AND a.created_at <= $2 GROUP BY 1, 2""",
        start, cutoff - timedelta(hours=24))
    by_ticker = defaultdict(dict)
    for r in counts:
        by_ticker[r["ticker"]][r["d"]] = r["c"]
    days = [(cutoff - timedelta(days=i + 1)).astimezone(nc.NEW_YORK).date() for i in range(span)]
    return {t: [per_day.get(d, 0) for d in days] for t, per_day in by_ticker.items()}


# ── news_label_outcomes ──────────────────────────────────────────────────────


@app.function(image=image, secrets=[db_secret], scaledown_window=5,
              timeout=STEP_CAPS["label"] + CHILD_STATIC_MARGIN_SECONDS)
def news_label_outcomes(deadline_epoch: float | None = None) -> dict:
    """Join matured scores to SIP daily-bar forward returns (§7.1). Only labels where D and D+h bars exist
    and each bar was fetched after its session had settled (news_core.bar_is_final)."""
    return asyncio.run(_bounded(_label(deadline_epoch), deadline_epoch, "label"))


async def _label(deadline_epoch: float | None = None) -> dict:
    import news_core as nc
    import news_io as io

    deadline = Deadline(deadline_epoch)
    conn = await _connect(io, deadline)
    try:
        # A label is written once (ON CONFLICT DO NOTHING), so only bars fetched after their session had
        # settled may feed one. A bar fetched too early is excluded and counted, never used.
        not_final = 0
        sessions = []
        for r in await conn.fetch(
                "SELECT bar_date, fetched_at FROM daily_bars WHERE ticker = $1 AND feed = 'sip' ORDER BY bar_date",
                LABEL_BENCHMARK):
            if nc.bar_is_final(r["bar_date"], r["fetched_at"]):
                sessions.append(r["bar_date"])
            else:
                not_final += 1
        if not sessions:
            summary = {"labeled": 0, "bars_not_final": not_final,
                       "error": f"no final {LABEL_BENCHMARK} SIP bars in daily_bars; nothing can be labeled"}
            await io.log_run(conn, "news-label", "fail", summary)
            return summary
        if deadline.expired():
            return _deadline_summary("before_labeling", labeled=0)
        pending = await conn.fetch(
            """SELECT t.ticker, t.session_date, t.scorer_version, t.news_score, h.h AS horizon
                 FROM news_ticker_scores t CROSS JOIN (VALUES (1), (5), (20)) AS h(h)
                WHERE t.news_score IS NOT NULL AND COALESCE(t.components->>'preview','false') <> 'true'
                  AND NOT EXISTS (SELECT 1 FROM news_score_outcomes o
                                   WHERE o.ticker = t.ticker AND o.session_date = t.session_date
                                     AND o.scorer_version = t.scorer_version AND o.horizon_days = h.h)""")
        if not pending:
            return {"labeled": 0, "pending": 0}
        tickers = sorted({r["ticker"] for r in pending} | {LABEL_BENCHMARK})
        first = min(r["session_date"] for r in pending)
        closes = defaultdict(dict)
        for r in await conn.fetch(
            """SELECT ticker, bar_date, close, fetched_at FROM daily_bars
                WHERE feed = 'sip' AND ticker = ANY($1) AND bar_date >= $2""",
            tickers, first):
            if nc.bar_is_final(r["bar_date"], r["fetched_at"]):
                closes[r["ticker"]][r["bar_date"]] = r["close"]
            else:
                not_final += 1

        out, immature, no_bars = [], 0, 0
        for r in pending:
            if r["ticker"] not in closes:
                no_bars += 1
                continue
            outcome = nc.label_outcome(r["news_score"], closes[r["ticker"]], closes[LABEL_BENCHMARK],
                                       sessions, r["session_date"], r["horizon"])
            if outcome is None:
                immature += 1
                continue
            out.append((r["ticker"], r["session_date"], r["scorer_version"], outcome.horizon_days, outcome.ret,
                        LABEL_BENCHMARK, outcome.abn_ret, outcome.hit))
        if out:
            await conn.executemany(
                """INSERT INTO news_score_outcomes (ticker, session_date, scorer_version, horizon_days, ret,
                                                    benchmark, abn_ret, hit)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING""", out)
        summary = {"labeled": len(out), "immature": immature, "no_sip_bars": no_bars, "benchmark": LABEL_BENCHMARK,
                   "bars_not_final": not_final}
        await io.log_run(conn, "news-label", "degraded" if no_bars else "ok", summary, items_total=len(pending))
        return summary
    finally:
        await conn.close()


# ── news_accuracy_eval ───────────────────────────────────────────────────────


@app.function(image=image, secrets=[db_secret], scaledown_window=5,
              timeout=STEP_CAPS["evaluation"] + CHILD_STATIC_MARGIN_SECONDS)
def news_accuracy_eval(force: bool = False, deadline_epoch: float | None = None) -> dict:
    """Weekly metrics (§7.2) and the weight decision (§8.3). Appends only; never touches a card."""
    return asyncio.run(_bounded(_evaluate(force, deadline_epoch), deadline_epoch, "evaluation"))


def _volume_bucket(z):
    if z is None:
        return None
    for label, low, high in VOLUME_Z_BUCKETS:
        if (low is None or z >= low) and (high is None or z < high):
            return label
    return None


async def _evaluate(force, deadline_epoch: float | None = None) -> dict:
    import news_core as nc
    import news_io as io

    deadline = Deadline(deadline_epoch)
    conn = await _connect(io, deadline)
    try:
        now = _utcnow()
        today = now.astimezone(nc.NEW_YORK).date()
        if not force and await conn.fetchval(
                "SELECT 1 FROM news_accuracy WHERE computed_on = $1 AND scorer_version = $2 LIMIT 1", today, nc.SCORER_VERSION):
            return {"skipped": f"evaluation for {today} already exists"}

        outcome_rows = await conn.fetch(
            """SELECT o.session_date, o.horizon_days, t.news_score, o.abn_ret, o.hit, t.top_event, t.volume_z, u.universe
                 FROM news_score_outcomes o
                 JOIN news_ticker_scores t USING (ticker, session_date, scorer_version)
                 LEFT JOIN ticker_universe u ON u.ticker = o.ticker
                WHERE o.scorer_version = $1""", nc.SCORER_VERSION)
        coverage_rows = await conn.fetch(
            """SELECT session_date, COUNT(*) AS total, COUNT(news_score) AS filled FROM news_ticker_scores
                WHERE scorer_version = $1 AND COALESCE(components->>'preview','false') <> 'true' GROUP BY 1""",
            nc.SCORER_VERSION)
        coverage_by_session = {r["session_date"]: r["filled"] / r["total"] for r in coverage_rows if r["total"]}

        accuracy_rows = []
        gate_source = None
        for horizon in nc.HORIZONS:
            horizon_rows = [r for r in outcome_rows if r["horizon_days"] == horizon]
            all_sessions = sorted({r["session_date"] for r in horizon_rows})
            for window in ACCURACY_WINDOWS:
                in_window = set(all_sessions[-window:])
                rows = [r for r in horizon_rows if r["session_date"] in in_window]
                if not rows:
                    continue
                cov = [coverage_by_session[s] for s in in_window if s in coverage_by_session]
                coverage = sum(cov) / len(cov) if cov else None
                slices = {("all", "ensemble"): rows}
                for r in rows:
                    for kind, value in (("event_type", r["top_event"]), ("asset_type", r["universe"]),
                                        ("volume_z", _volume_bucket(r["volume_z"]))):
                        if value:
                            slices.setdefault((kind, value), []).append(r)
                for (kind, value), members in slices.items():
                    m = nc.compute_slice_metrics(
                        [(r["session_date"], r["news_score"], r["abn_ret"], r["hit"]) for r in members], horizon, coverage)
                    accuracy_rows.append((today, nc.SCORER_VERSION, horizon, window, kind, value, m.n_obs, m.coverage,
                                          m.hit_rate, m.hit_rate_lo, m.hit_rate_hi, m.rank_ic, m.ic_tstat, m.icir,
                                          m.decile_spread, m.monotonicity, m.brier, None))
                    if (horizon, window, kind) == (5, 250, "all"):
                        gate_source = (len(in_window), m)
        if accuracy_rows:
            await conn.executemany(
                """INSERT INTO news_accuracy (computed_on, scorer_version, horizon_days, window_sessions, slice_kind,
                       slice_value, n_obs, coverage, hit_rate, hit_rate_lo, hit_rate_hi, rank_ic, ic_tstat, icir,
                       decile_spread, monotonicity, brier, delta_ic)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
                   ON CONFLICT DO NOTHING""", accuracy_rows)

        if not force and await conn.fetchval(
                """SELECT 1 FROM confluence_news_weights
                    WHERE decided_by = 'evaluator' AND (effective_from AT TIME ZONE 'America/New_York')::date = $1
                    LIMIT 1""", today):
            decision = {"skipped": f"weight decision for {today} already exists", "wrote": False}
        else:
            decision = await _decide_weight(conn, now, gate_source)
        summary = {"computed_on": str(today), "accuracy_rows": len(accuracy_rows), "labeled_outcomes": len(outcome_rows),
                   "weight": decision,
                   "note": "delta_ic is NULL: ticker_cards keeps no history, so the gate cannot pass yet"}
        await io.log_run(conn, "news-accuracy-eval", "ok", summary, items_total=len(outcome_rows))
        return summary
    finally:
        await conn.close()


async def _decide_weight(conn, now, gate_source) -> dict:
    import news_core as nc

    last = await conn.fetchrow(
        "SELECT status, weight, metrics FROM confluence_news_weights ORDER BY effective_from DESC LIMIT 1")
    if last is None:
        state = nc.WeightState("shadow", 0.0)
    else:
        previous = json.loads(last["metrics"]) if isinstance(last["metrics"], str) else dict(last["metrics"])
        state = nc.WeightState(last["status"], float(last["weight"]), bool(previous.get("gate_passed_last", False)),
                               int(previous.get("delta_ic_negative_streak", 0)), int(previous.get("weeks_demoted", 0)))
    if state.status == "override":
        return {"status": "override", "weight": state.weight, "wrote": False}

    n_sessions, m = gate_source if gate_source else (0, None)
    gate = nc.GateInputs(
        n_sessions, m.n_obs if m else 0, m.rank_ic if m else None, m.ic_tstat if m else None,
        None, None, None, m.monotonicity if m else None)  # ΔIC unavailable -> gate cannot pass
    passed = nc.gate_passes(gate)
    new = nc.next_weight_state(state, passed, gate.mean_ic_5d, gate.ic_tstat_5d, {}, None)

    prefix = nc.weight_version(now, 0)[:-1]
    sequence = (await conn.fetchval("SELECT COUNT(*) FROM confluence_news_weights WHERE weight_version LIKE $1",
                                    prefix + "%")) + 1
    metrics = {"gate_passed_last": new.gate_passed_last, "delta_ic_negative_streak": new.delta_ic_negative_streak,
               "weeks_demoted": new.weeks_demoted, "n_sessions_5d_250": n_sessions,
               "n_pairs_5d_250": gate.n_pairs, "rank_ic_5d": gate.mean_ic_5d, "ic_tstat_5d": gate.ic_tstat_5d,
               "monotonicity_5d": gate.monotonicity_5d, "delta_ic": None,
               "scorer_weight_proposal": nc.propose_scorer_weights({})}
    await conn.execute(
        """INSERT INTO confluence_news_weights (weight_version, effective_from, status, weight, scorer_version, metrics, decided_by)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'evaluator')""",
        nc.weight_version(now, sequence), now, new.status, new.weight, nc.SCORER_VERSION, json.dumps(metrics))
    return {"status": new.status, "weight": new.weight, "gate_passed": passed, "wrote": True}


# ── alpaca_live_poller ───────────────────────────────────────────────────────


@app.function(image=image, secrets=[market_secret, db_secret, aws_secret], scaledown_window=5,
              timeout=STEP_CAPS["price_snapshot"] + CHILD_STATIC_MARGIN_SECONDS)
def alpaca_live_poller(deadline_epoch: float | None = None) -> dict:
    """IEX snapshots for the live set; changed tickers only -> Neon live_prices, mirrored to DynamoDB."""
    return asyncio.run(_bounded(_poll(deadline_epoch), deadline_epoch, "price_snapshot"))


async def _poll(deadline_epoch: float | None = None) -> dict:
    import news_io as io

    deadline = Deadline(deadline_epoch)
    store = io.DynamoStore()
    conn = await _connect(io, deadline)
    try:
        live_set = [r["ticker"] for r in await conn.fetch(
            """SELECT ticker FROM (
                   SELECT ticker, 1 AS rank FROM paper_positions
                   UNION SELECT ticker, 2 FROM paper_watchlists WHERE active
                   UNION SELECT ticker, 3 FROM watchlist_items
                   UNION SELECT ticker, 4 FROM live_prices) t
                GROUP BY ticker ORDER BY MIN(rank), ticker LIMIT $1""", LIVE_SET_CAP)]
        if not live_set:
            return {"skipped": "empty live set"}
        snapshots: dict[str, dict] = {}
        budget_stopped = False
        deadline_hit = False
        for batch in io.chunked(live_set, io.SNAPSHOT_BATCH):
            if deadline.expired():
                deadline_hit = True
                break
            try:
                snapshots.update(io.fetch_snapshots(store, list(batch), **_dl(deadline)))
            except io.AlpacaBudgetExhausted:
                budget_stopped = True  # the poller skips a minute rather than queueing
                break
        current = {r["ticker"]: float(r["price"]) for r in await conn.fetch(
            "SELECT ticker, price FROM live_prices WHERE ticker = ANY($1)", list(snapshots))}
        changed = {}
        for ticker, snap in snapshots.items():
            trade = snap.get("latestTrade") or {}
            price, traded_at = trade.get("p"), trade.get("t")
            if price is None or traded_at is None or current.get(ticker) == float(price):
                continue
            volume = trade.get("s")  # last trade size, the same meaning the Finnhub feeder writes
            changed[ticker] = (float(price), int(volume) if volume is not None else None, io.parse_iso(traded_at))
        if changed:
            await conn.executemany(
                """INSERT INTO live_prices (ticker, price, volume, traded_at) VALUES ($1,$2,$3,$4)
                   ON CONFLICT (ticker) DO UPDATE SET price = EXCLUDED.price, volume = EXCLUDED.volume,
                       traded_at = EXCLUDED.traded_at, updated_at = now()
                   WHERE EXCLUDED.traded_at >= live_prices.traded_at""",  # never overwrite a newer tick (other feeders write here)
                [(t, p, v, ts) for t, (p, v, ts) in changed.items()])
        written, deferred = store.put_live_prices(
            {t: (p, io.iso_utc(ts)) for t, (p, _v, ts) in changed.items()},
            min(LIVE_POLLER_WRITE_DEADLINE_SECONDS, max(deadline.remaining(), 0.0)))  # pacing stops at the deadline
        summary = {"live_set": len(live_set), "snapshots": len(snapshots), "changed": len(changed),
                   "dynamo_written": written, "dynamo_deferred": deferred, "budget_exhausted": budget_stopped}
        if deadline_hit or deferred and deadline.expired():
            summary.update(deadline_exceeded=True, stage="snapshots" if deadline_hit else "dynamo_mirror")
        return summary
    finally:
        await conn.close()


# ── bounded three-start schedule ────────────────────────────────────────────


@app.function(image=image, timeout=30)
def dispatch_status() -> dict:
    """Report deployed dispatcher flags without contacting providers or databases."""
    return {
        "dispatcher_enabled": _dispatcher_enabled(os.environ.get("NWF5_DISPATCH_ENABLED")),
        "batch_scoring_enabled": os.environ.get("NEWS_BATCH_SCORING") == "1",
        "schedule_enabled": os.environ.get("NWF5_DISPATCH_ENABLED") == "1",
        "batch_profile": os.environ.get("NWF5_BATCH_PROFILE", news_core.DEFAULT_BATCH_PROFILE),
        "batch_budget_seconds": BATCH_BUDGET_SECONDS,
    }


def _previous_session_iso() -> str:
    closed = news_core.closed_dates_from_env(os.environ.get("NWF5_CLOSED_DATES"))
    today = _utcnow().astimezone(news_core.NEW_YORK).date()
    return news_core.previous_trading_day(today, closed).isoformat()


def _launchers() -> dict:
    """Step name -> start(child_deadline_epoch), which spawns the child and returns its FunctionCall.

    Each child is spawned, not awaited with .remote(), so the coordinator holds a handle it can cancel.
    Names resolve when called, which is how the tests substitute fakes.
    """
    return {
        "ingest": lambda d: news_ingest.spawn.aio(True, d),
        "score": lambda d: news_score_articles.spawn.aio(None, False, d),
        "corroborate": lambda d: news_corroborate.spawn.aio(d),
        "price_snapshot": lambda d: alpaca_live_poller.spawn.aio(d),
        # Recovery for a final that was deferred (unscored articles) or never ran: the same aggregate job,
        # for the previous session. It no-ops ("final already exists") when nothing is missing.
        "recover_prev_final": lambda d: news_aggregate.spawn.aio(_previous_session_iso(), False, False, True, d),
        "preview_aggregate": lambda d: news_aggregate.spawn.aio(None, True, False, True, d),
        # The only final writer in batch mode: score runs with finalize_batch False, so no second final is spawned.
        "final_aggregate": lambda d: news_aggregate.spawn.aio(None, False, False, True, d),
        "label": lambda d: news_label_outcomes.spawn.aio(d),
        "evaluation": lambda d: news_accuracy_eval.spawn.aio(False, d),
    }


def _profile_cron(role: str) -> str:
    return news_core.BATCH_PROFILE_CRONS[BATCH_PROFILE][role]


def _batch_plan(role: str, profile: str | None = None) -> list:
    """Ordered (name, start) steps for one slot role of the selected schedule profile."""
    try:
        names = news_core.BATCH_PROFILE_STEPS[profile or BATCH_PROFILE][role]
    except KeyError:
        raise ValueError(f"unknown batch slot {role!r} for profile {profile or BATCH_PROFILE!r}") from None
    launchers = _launchers()
    return [(name, launchers[name]) for name in names]


async def _cancel_call(call) -> str:
    """Ask Modal to cancel a child and terminate its container. Reports what was requested, not what happened."""
    try:
        await asyncio.wait_for(call.cancel.aio(terminate_containers=True), timeout=CANCEL_WAIT_SECONDS)
        return "requested"
    except Exception as exc:  # noqa: BLE001 - reporting, not handling
        return f"failed:{type(exc).__name__}"


# The count each step exists to produce. Zero means the step ran and produced nothing.
_OUTPUT_COUNT = {"ingest": "fetched", "score": "scored", "corroborate": "tickers", "price_snapshot": "snapshots",
                 "recover_prev_final": "tickers", "preview_aggregate": "tickers", "final_aggregate": "tickers",
                 "label": "labeled", "evaluation": "accuracy_rows"}


def _outcome(name: str, result) -> tuple:
    """(status, reason) for a child's returned summary. Only a step that did its work completely is "ok".

    Empty, skipped, partial, deferred, deadline-stopped and error-reporting summaries are each reported as
    themselves. Reasons are fixed strings, never copied provider text. The one skip counted as success is the
    recovery step finding the previous final already present: that is the state it exists to verify.
    """
    if not isinstance(result, dict) or not result:
        return "empty", "child returned nothing"
    if result.get("deadline_exceeded"):
        return "deadline", str(result.get("stage"))
    if "deferred" in result:
        return "deferred", "final withheld while articles in its window are unscored"
    if result.get("error"):
        return "failed", "child reported an error"
    skipped = result.get("skipped")
    if skipped:
        if name == "recover_prev_final" and "already exists" in str(skipped):
            return "ok", "previous final already present"
        return "skipped", str(skipped)
    if result.get("budget_exhausted") or result.get("more_pending"):
        return "partial", "vendor budget exhausted or more articles pending"
    if result.get("dynamo_deferred"):
        return "partial", "live-price mirror writes deferred"
    if result.get("unscored_articles_in_window") or result.get("tickers_incomplete"):
        return "partial", "rows built without the unscored articles"
    if result.get("no_sip_bars") or result.get("bars_not_final"):
        return "partial", "some bars missing or not yet final"
    if result.get(_OUTPUT_COUNT.get(name, ""), 1) == 0:
        return "empty", "step produced nothing"
    return "ok", None


def _classify(name: str, result, seconds: float) -> dict:
    status, reason = _outcome(name, result)
    entry = {"name": name, "status": status, "seconds": round(seconds, 1), "result": result}
    if reason:
        entry["reason"] = reason
    return entry


async def _run_child(name: str, launch, window: float) -> dict:
    """Run one child for at most `window` seconds; whatever happens, it is finished or cancelled on return."""
    started = time.time()
    child_deadline = started + window - CHILD_EXIT_MARGIN_SECONDS  # the child stops itself before we cancel it
    call = None
    waiter = None
    try:
        call = await launch(child_deadline)
        waiter = asyncio.ensure_future(call.get.aio())
        done, _ = await asyncio.wait({waiter}, timeout=window)
        if waiter in done:
            try:
                result = waiter.result()
            except Exception as exc:  # the exception type only; error text can carry provider detail
                return {"name": name, "status": "failed", "seconds": round(time.time() - started, 1),
                        "error": type(exc).__name__}
            return _classify(name, result, time.time() - started)
        waiter.cancel()
        await asyncio.gather(waiter, return_exceptions=True)
        cancel = await _cancel_call(call)
        return {"name": name, "status": "timeout", "seconds": round(time.time() - started, 1), "cancel": cancel}
    except asyncio.CancelledError:
        # The coordinator itself was cancelled (platform timeout): never leave the child running behind us.
        if waiter is not None and not waiter.done():
            waiter.cancel()
        if call is not None:
            await asyncio.shield(_cancel_call(call))
        raise
    except Exception as exc:  # noqa: BLE001 - the launch itself failed
        return {"name": name, "status": "failed", "seconds": round(time.time() - started, 1),
                "error": type(exc).__name__}


async def _run_plan(plan: list, budget_seconds: float) -> dict:
    """Run steps in order inside ONE wall-clock budget that covers every child, wait and cancel.

    A step starts only if it can finish: it gets min(its cap, time left) and is skipped when that is under
    STEP_MIN_START_SECONDS. A failed, timed-out or deadline-stopped step does not block later steps (each one
    guards itself: the final defers while articles are unscored), but nothing starts past the budget, and
    the result names every step that did not finish. It exits as soon as the plan is done.
    """
    entry = time.time()
    batch_deadline = entry + budget_seconds - BATCH_CANCEL_RESERVE_SECONDS - BATCH_STARTUP_ALLOWANCE_SECONDS
    steps: list = []
    for name, launch in plan:
        window = news_core.step_window(batch_deadline, time.time(), STEP_CAPS[name], STEP_MIN_START_SECONDS)
        if window is None:
            steps.append({"name": name, "status": "not_started", "reason": "batch_budget"})
            continue
        steps.append(await _run_child(name, launch, window))

    def named(status: str) -> list:
        return [x["name"] for x in steps if x["status"] == status]

    return {
        # "complete" only when every step did its work completely; anything else is "incomplete" and named below.
        "status": "complete" if all(x["status"] == "ok" for x in steps) else "incomplete",
        "budget_seconds": budget_seconds, "elapsed_seconds": round(time.time() - entry, 1), "steps": steps,
        "failed": named("failed"), "timed_out": named("timeout"), "stopped_at_deadline": named("deadline"),
        "deferred": named("deferred"), "not_started": named("not_started"), "skipped": named("skipped"),
        "empty": named("empty"), "partial": named("partial"),
    }


async def _batch_start(role: str) -> dict:
    """One market-data batch: opt-in gate, trading-day gate, then the slot's steps under one budget.

    A non-trading day starts nothing. A year with no holiday rule raises, which fails the slot closed.
    """
    if not _dispatcher_enabled(os.environ.get("NWF5_DISPATCH_ENABLED")):
        return {"slot": role, "status": "disabled"}
    closed = news_core.closed_dates_from_env(os.environ.get("NWF5_CLOSED_DATES"))
    if not news_core.is_trading_day(_utcnow().astimezone(news_core.NEW_YORK).date(), closed):
        return {"slot": role, "status": "skipped_non_trading_day"}
    report = await _run_plan(_batch_plan(role), BATCH_BUDGET_SECONDS)
    return {"slot": role, "profile": BATCH_PROFILE, **report}


# The coordinator's own platform timeout IS the batch budget: even a hung coordinator cannot outlive it.
@app.function(image=image, schedule=_et_cron(_profile_cron("a")),
              timeout=BATCH_BUDGET_SECONDS, retries=0, max_containers=1, scaledown_window=5)
async def batch_slot_a() -> dict:
    return await _batch_start("a")


@app.function(image=image, schedule=_et_cron(_profile_cron("b")),
              timeout=BATCH_BUDGET_SECONDS, retries=0, max_containers=1, scaledown_window=5)
async def batch_slot_b() -> dict:
    return await _batch_start("b")


@app.function(image=image, schedule=_et_cron(_profile_cron("c")),
              timeout=BATCH_BUDGET_SECONDS, retries=0, max_containers=1, scaledown_window=5)
async def batch_slot_c() -> dict:
    return await _batch_start("c")


@app.function(image=image, schedule=_et_cron("0 10 * * 6"),
              timeout=WEEKLY_EVAL_BUDGET_SECONDS, retries=0, max_containers=1, scaledown_window=5)
async def weekly_accuracy_eval() -> dict:
    """Weekly metrics only; never starts market-data ingestion or snapshots. Same budget rules as a batch."""
    report = await _run_plan([("evaluation", _launchers()["evaluation"])], WEEKLY_EVAL_BUDGET_SECONDS)
    return {"slot": "weekly", **report}


# ── entrypoints ──────────────────────────────────────────────────────────────


@app.local_entrypoint()
def main():
    """modal run deploy/aws-modal-news/modal_app.py::main  (the read-only reachability check)"""
    report = smoke.remote()
    print(json.dumps(report, indent=2))
    assert report["alpaca_ok"], "Alpaca unreachable"
    assert report["dynamodb_ok"], f"DynamoDB tables not all reachable: {report['dynamodb_tables']}"
    assert report["neon_ok"], "Neon unreachable"
    print("smoke OK")


@app.local_entrypoint()
def run(job: str, session: str = "", preview: bool = False, force: bool = False):
    """modal run deploy/aws-modal-news/modal_app.py::run --job news_ingest"""
    jobs = {
        "news_ingest": lambda: news_ingest.remote(),
        "news_score_articles": lambda: news_score_articles.remote(None),
        "news_corroborate": lambda: news_corroborate.remote(),
        "news_aggregate": lambda: news_aggregate.remote(session or None, preview, force),
        "news_label_outcomes": lambda: news_label_outcomes.remote(),
        "news_accuracy_eval": lambda: news_accuracy_eval.remote(force),
        "alpaca_live_poller": lambda: alpaca_live_poller.remote(),
    }
    if job not in jobs:
        raise SystemExit(f"unknown job {job!r}; choose one of: {', '.join(jobs)}")
    print(json.dumps(jobs[job](), indent=2, default=str))
