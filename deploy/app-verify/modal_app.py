"""Pipeline 5 (`nwf5`) — the 1 PM app-wide hydrate + verify + report run.

Weekdays at 13:00 America/New_York this job:

  1. verifies   GET  /api/pipeline/app-verify      data freshness, before
  2. checks     GET  /api/health + public pages    dependencies and pages
  3. hydrates   Alpaca snapshots -> POST /api/signals/live
                                                   live prices for every active
                                                   ticker (the one lane that is
                                                   *correct* to refresh mid-session)
  4. verifies   GET  /api/pipeline/app-verify      data freshness, after
  5. emails     POST /api/pipeline/email-digest    user digest fan-out: "daily"
                                                   every run, "weekly" on Mondays
                                                   (dry run unless the portal has
                                                   USER_EMAILS_ENABLED=true)
  6. reports    POST /api/pipeline/app-report      run log row + Resend email to
                                                   the owner

Why it does NOT re-run card hydration when cards are stale: the card hydrator
(scripts/hydrate-local.mjs, nightly via hydrate-universe.yml) fetches daily bars
with no `end`, so at 13:00 it would card every ticker against today's partial
bar. Stale cards are reported here and fixed by the after-close run.

Cloud-only by construction (docs/cloud-only-mode.md): config comes from Modal
Secrets, every target is the portal's public HTTPS surface, no local files, no
yfinance, and PORTAL_URL is required (no silent default to production). The
container holds bearer secrets and an Alpaca data key — never a database URL and
never the Resend key (the portal sends email).

Secrets:
    nuwrrrld-verify   PORTAL_URL, CRON_SECRET, PORTAL_PUSH_SECRET
    nuwrrrld-market   ALPACA_API_KEY, ALPACA_API_SECRET (shared with nwf4)

Deploy / run (Modal CLI lives in mamba base):
    modal deploy deploy/app-verify/modal_app.py
    modal run deploy/app-verify/modal_app.py              # full run now
    modal run deploy/app-verify/modal_app.py --dry-run    # no writes, no user email
"""

from __future__ import annotations

import os
import time
import uuid
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import modal

app = modal.App("nwf5-verify")

image = modal.Image.debian_slim(python_version="3.11").pip_install("httpx==0.27.2")

# httpx lives in the image; this keeps `modal deploy` from requiring it locally.
with image.imports():
    import httpx

verify_secret = modal.Secret.from_name("nuwrrrld-verify")
market_secret = modal.Secret.from_name("nuwrrrld-market")

NY = ZoneInfo("America/New_York")
HTTP_TIMEOUT_S = 60.0
ALPACA_DATA_BASE = "https://data.alpaca.markets"
ALPACA_LIVE_FEED = "iex"
ALPACA_BATCH = 150
LIVE_PUSH_BATCH = 500
# Shared Alpaca key (~200 req/min across all pipelines): space our calls out.
ALPACA_SPACING_S = 0.4
LIVE_PRICE_SAMPLE = 5

# Public pages must render; protected ones must not 5xx (a redirect is correct).
PUBLIC_PAGES = (
    "/",
    "/pricing",
    "/signals",
    "/launch",
    "/portfolio-intelligence",
    "/ai-assistant",
    "/privacy-policy",
    "/terms-of-service",
)
PROTECTED_PAGES = ("/dashboard", "/dashboard/signals", "/dashboard/portfolio")


def _env(name: str) -> str:
    """Required config. KeyError-style failure, never a default."""
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"nwf5: {name} is not set in its Modal Secret")
    return value


def _portal() -> str:
    url = _env("PORTAL_URL").rstrip("/")
    host = url.split("://", 1)[-1].split("/", 1)[0].split(":", 1)[0]
    if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or host.endswith(".local"):
        raise RuntimeError(f"nwf5: PORTAL_URL points at a local host ({host}); cloud-only job")
    return url


def _bearer(name: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {_env(name)}"}


def _row(row_id: str, status: str, detail: str, label: str | None = None) -> dict:
    out = {"id": row_id, "status": status, "detail": detail[:300]}
    if label:
        out["label"] = label
    return out


# ── 1/4. Verify ─────────────────────────────────────────────────────────────


def _verify(client: httpx.Client) -> list[dict]:
    try:
        res = client.get(f"{_portal()}/api/pipeline/app-verify", headers=_bearer("CRON_SECRET"))
    except httpx.HTTPError as exc:
        return [_row("app-verify", "fail", f"unreachable: {exc}", "Verification route")]
    if res.status_code != 200:
        return [_row("app-verify", "fail", f"HTTP {res.status_code}", "Verification route")]
    return list(res.json().get("checks", []))


# ── 2. Health + pages ───────────────────────────────────────────────────────


def _health(client: httpx.Client) -> list[dict]:
    try:
        res = client.get(f"{_portal()}/api/health")
        body = res.json()
    except (httpx.HTTPError, ValueError) as exc:
        return [_row("health", "fail", f"unreachable: {exc}", "Health route")]
    rows = []
    for dep in ("neon", "mcp", "stripe", "openrouter", "clerk"):
        info = body.get(dep) or {}
        status = info.get("status", "down")
        mapped = {"ok": "ok", "degraded": "warn", "not_configured": "warn"}.get(status, "fail")
        latency = info.get("latencyMs")
        detail = status + (f", {latency}ms" if latency is not None else "")
        if info.get("error"):
            detail += f" — {info['error']}"
        rows.append(_row(dep, mapped, detail, dep.capitalize()))
    return rows


def _page(client: httpx.Client, path: str, protected: bool) -> dict:
    started = time.monotonic()
    try:
        res = client.get(f"{_portal()}{path}", follow_redirects=not protected)
    except httpx.HTTPError as exc:
        return _row(path, "fail", f"unreachable: {exc}")
    ms = int((time.monotonic() - started) * 1000)
    code = res.status_code
    if code >= 500:
        return _row(path, "fail", f"HTTP {code}, {ms}ms")
    if protected or code < 400:
        return _row(path, "ok", f"HTTP {code}, {ms}ms")
    return _row(path, "warn", f"HTTP {code}, {ms}ms")


def _pages(client: httpx.Client) -> list[dict]:
    rows = [_page(client, p, protected=False) for p in PUBLIC_PAGES]
    rows += [_page(client, p, protected=True) for p in PROTECTED_PAGES]
    return rows


# ── 3. Hydrate live prices ──────────────────────────────────────────────────


def _active_tickers(client: httpx.Client) -> list[str]:
    res = client.get(
        f"{_portal()}/api/pipeline/hydrate-universe", headers=_bearer("PORTAL_PUSH_SECRET")
    )
    res.raise_for_status()
    return [t for t in res.json().get("tickers", []) if isinstance(t, str)]


def _alpaca_snapshots(client: httpx.Client, tickers: list[str]) -> tuple[list[dict], list[str]]:
    """Latest trade per ticker from Alpaca snapshots. Returns (rows, missing)."""
    headers = {
        "APCA-API-KEY-ID": _env("ALPACA_API_KEY"),
        "APCA-API-SECRET-KEY": _env("ALPACA_API_SECRET"),
    }
    by_alpaca = {t.replace("-", "."): t for t in tickers}
    symbols = list(by_alpaca)
    rows: list[dict] = []
    for i in range(0, len(symbols), ALPACA_BATCH):
        if i:
            time.sleep(ALPACA_SPACING_S)
        batch = symbols[i : i + ALPACA_BATCH]
        res = client.get(
            f"{ALPACA_DATA_BASE}/v2/stocks/snapshots",
            params={"symbols": ",".join(batch), "feed": ALPACA_LIVE_FEED},
            headers=headers,
        )
        res.raise_for_status()
        for sym, snap in (res.json() or {}).items():
            trade = (snap or {}).get("latestTrade") or {}
            price, traded_at = trade.get("p"), trade.get("t")
            if not price or not traded_at or sym not in by_alpaca:
                continue
            daily = (snap or {}).get("dailyBar") or {}
            rows.append(
                {
                    "ticker": by_alpaca[sym],
                    "price": price,
                    "tradedAt": traded_at,
                    "volume": daily.get("v"),
                }
            )
    got = {r["ticker"] for r in rows}
    return rows, [t for t in tickers if t not in got]


def _hydrate_live_prices(client: httpx.Client, dry_run: bool) -> dict:
    try:
        tickers = _active_tickers(client)
    except httpx.HTTPError as exc:
        return _row("live-prices", "fail", f"universe read failed: {exc}", "Live prices")
    if not tickers:
        return _row("live-prices", "fail", "active universe is empty", "Live prices")

    try:
        rows, missing = _alpaca_snapshots(client, tickers)
    except httpx.HTTPError as exc:
        # Fail closed on cloud hosts: no yfinance fallback (market-data-fallback rule).
        return _row("live-prices", "fail", f"alpaca snapshots failed: {exc}", "Live prices")

    detail = f"{len(rows)}/{len(tickers)} tickers from alpaca ({ALPACA_LIVE_FEED})"
    if missing:
        detail += f", missing {len(missing)} e.g. {', '.join(missing[:LIVE_PRICE_SAMPLE])}"
    if dry_run:
        return _row("live-prices", "skip", f"dry run — {detail}", "Live prices")

    written = 0
    for i in range(0, len(rows), LIVE_PUSH_BATCH):
        res = client.post(
            f"{_portal()}/api/signals/live",
            headers=_bearer("PORTAL_PUSH_SECRET"),
            json={"prices": rows[i : i + LIVE_PUSH_BATCH]},
        )
        if res.status_code >= 300:
            return _row("live-prices", "fail", f"push HTTP {res.status_code} after {written}", "Live prices")
        written += int((res.json() or {}).get("written", 0))

    if rows and written == 0:
        # upsertLivePrices swallows DB errors and reports 0 written.
        return _row("live-prices", "fail", f"{detail}, but portal wrote 0 rows", "Live prices")
    coverage = len(rows) / len(tickers)
    status = "ok" if coverage >= 0.9 else "warn" if coverage >= 0.5 else "fail"
    return _row("live-prices", status, f"{detail}, {written} upserted", "Live prices")


def _cards_note(before: list[dict]) -> dict:
    cards = next((c for c in before if c.get("id") == "cards-fresh"), None)
    if not cards or cards.get("status") == "ok":
        return _row("cards", "skip", "fresh — nothing to do", "Ticker cards")
    return _row(
        "cards",
        "warn",
        f"{cards.get('detail', 'stale')} — left for the after-close run "
        "(midday re-carding would use a partial bar)",
        "Ticker cards",
    )


# ── 5. User email fan-out ───────────────────────────────────────────────────


def _email_digests(client: httpx.Client, now_ny: datetime, dry_run: bool) -> list[dict]:
    cadences = ["daily"] + (["weekly"] if now_ny.weekday() == 0 else [])
    rows = []
    for cadence in cadences:
        try:
            res = client.post(
                f"{_portal()}/api/pipeline/email-digest",
                headers=_bearer("CRON_SECRET"),
                json={"frequency": cadence, "dry_run": dry_run},
            )
            body = res.json()
        except (httpx.HTTPError, ValueError) as exc:
            rows.append(_row(f"digest-{cadence}", "fail", f"unreachable: {exc}", f"{cadence} digest"))
            continue
        if res.status_code != 200:
            rows.append(_row(f"digest-{cadence}", "fail", f"HTTP {res.status_code}", f"{cadence} digest"))
            continue
        eligible, sent = body.get("eligible", 0), body.get("sent", 0)
        if body.get("dryRun"):
            why = body.get("reason") or "dry run"
            rows.append(_row(f"digest-{cadence}", "skip", f"{eligible} eligible, not sent ({why})", f"{cadence} digest"))
        else:
            status = "ok" if body.get("ok") else "fail"
            rows.append(_row(f"digest-{cadence}", status, f"sent {sent}/{eligible}", f"{cadence} digest"))
    return rows


# ── 6. Report ───────────────────────────────────────────────────────────────


def _report(client: httpx.Client, report: dict) -> dict:
    try:
        res = client.post(
            f"{_portal()}/api/pipeline/app-report", headers=_bearer("CRON_SECRET"), json=report
        )
        return {"status": res.status_code, **(res.json() if res.content else {})}
    except (httpx.HTTPError, ValueError) as exc:
        return {"status": None, "error": str(exc)}


def _worst(rows: list[dict]) -> str:
    statuses = {r.get("status") for r in rows}
    return "fail" if "fail" in statuses else "warn" if "warn" in statuses else "ok"


@app.function(
    image=image,
    secrets=[verify_secret, market_secret],
    schedule=modal.Cron("0 13 * * 1-5", timezone="America/New_York"),
    timeout=900,
)
def run(dry_run: bool = False) -> dict:
    started = datetime.now(timezone.utc)
    now_ny = started.astimezone(NY)
    run_id = f"nwf5-{now_ny:%Y-%m-%d}-{uuid.uuid4().hex[:6]}"
    print(f"[nwf5] {run_id} start dry_run={dry_run}")

    with httpx.Client(timeout=HTTP_TIMEOUT_S) as client:
        before = _verify(client)
        health = _health(client)
        pages = _pages(client)
        hydration = [_hydrate_live_prices(client, dry_run), _cards_note(before)]
        after = _verify(client)
        emails = _email_digests(client, now_ny, dry_run)

        report = {
            "run_id": run_id,
            "started_at": started.isoformat(),
            "finished_at": datetime.now(timezone.utc).isoformat(),
            "dry_run": dry_run,
            "before": before,
            "after": after,
            "hydration": hydration,
            "pages": pages,
            "health": health,
            "emails": emails,
        }
        delivered = _report(client, report)

    overall = _worst(after + hydration + pages + health)
    print(f"[nwf5] {run_id} overall={overall} report={delivered}")
    for row in after + hydration + pages + health + emails:
        if row.get("status") in {"warn", "fail"}:
            print(f"[nwf5]   {row['status']:4} {row['id']}: {row.get('detail', '')}")

    if delivered.get("status") != 200:
        raise RuntimeError(f"nwf5: report not delivered ({delivered})")
    # Fail the Modal run so a red app shows up in `modal app logs` / the dashboard,
    # after the report email has already gone out.
    if overall == "fail":
        raise RuntimeError(f"nwf5: verification failed — see report email for {run_id}")
    return {"run_id": run_id, "overall": overall, "report": delivered}


@app.local_entrypoint()
def main(dry_run: bool = False) -> None:
    print(run.remote(dry_run=dry_run))
