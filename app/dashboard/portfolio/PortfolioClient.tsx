"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { getCsvFileSizeError, getCsvRowCountError, getCsvImportResponseError, prepareCsvSymbolPreview, parseTickerCsvChecked } from "@/lib/watchlist-csv";
import { isPortfolioHealth, type WatchlistItem, type PortfolioHealth, type OptimizerSuggestion } from "@/lib/portfolio";
import HoldingsCsvReview from "./HoldingsCsvReview";
import { consumeSSE } from "@/lib/shared/sse";

interface SectorEntry {
  name: string;
  changePct: number;
  returns: Record<string, number>;
  aiScore: number | null;
  aiAction: string | null;
}

/** How many watchlist rows render before the list is opt-in. A seeded
 *  full-universe watchlist is ~1000 entries; rendering every one on mount
 *  costs more than it tells anyone. */
const WATCHLIST_WINDOW = 50;

/** User-facing copy for a failed /api/portfolio/health-ai call, keyed on the
 *  route's error code and (for 503s) the reason it derives from the model
 *  chain's error. Added after the 2026-12-08 production failure where a
 *  ~25s free-model chain walk surfaced only "try again shortly": each branch
 *  names the actual cause and what the user can do about it. */
function healthCheckErrorCopy(status: number, code: string, reason: string): string {
  if (code === "daily_limit_reached") return "Today's AI usage limit is reached — it resets at midnight UTC.";
  if (code === "rate_limit_exceeded") return "Too many checks in the last minute — wait a moment and try again.";
  if (code === "AI not configured") return "The health check isn't configured on this deployment.";
  if (code === "AI unavailable") {
    switch (reason) {
      case "provider_rate_limited": return "The AI provider is rate-limiting requests right now — try again in a few minutes.";
      case "provider_quota_exceeded": return "The AI provider's free quota is exhausted — try again later.";
      case "provider_rejected_key": return "The AI provider rejected this deployment's API key — this is a configuration issue, not something you did.";
      case "models_returned_empty": return "The AI models answered with empty responses — try again shortly.";
      case "models_unavailable": return "The configured AI models are unavailable right now — try again later.";
      case "provider_error": return "The AI provider is having an outage — try again shortly.";
      case "timed_out": return "No AI model answered in time — the free models are busy, try again shortly.";
      default: return "No AI model answered — try again shortly.";
    }
  }
  if (status === 429) return "Too many requests — wait a moment and try again.";
  return "Health check unavailable — try again shortly.";
}

interface Props {
  initialWatchlist: WatchlistItem[];
  gainers: SectorEntry[];
  losers: SectorEntry[];
  /** Freshness of the sector-rotation quotes, from gcp3 /industry-intel
   *  (`quotes_as_of`, falling back to the payload date). Null when the
   *  upstream response predates the field or the fetch failed — the line is
   *  simply not rendered then. */
  sectorQuotesAsOf?: string | null;
  /** True when gcp3 marked the industry payload partial (some ETFs unpriced). */
  sectorPartial?: boolean;
}

function SectorRow({ sector }: { sector: SectorEntry }) {
  const [open, setOpen] = useState(false);
  const up = sector.changePct >= 0;
  const action = (sector.aiAction ?? "").toUpperCase();
  const badge =
    action === "BUY" ? "port-sector-badge--buy" :
    action === "SELL" ? "port-sector-badge--sell" :
    "port-sector-badge--hold";
  const badgeLabel = action === "BUY" ? "BUY" : action === "SELL" ? "SELL" : "HOLD";

  return (
    <button
      className={`port-sector-row${open ? " port-sector-row--expanded" : ""}`}
      onClick={() => setOpen(o => !o)}
      aria-expanded={open}
    >
      <div style={{ flex: 1, textAlign: "left" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span className="port-sector-name">{sector.name}</span>
          <span className={`port-sector-change port-sector-change--${up ? "up" : "down"}`}>
            {up ? "+" : ""}{sector.changePct.toFixed(2)}%
          </span>
        </div>
        {open && (
          <div className="port-sector-detail">
            {sector.returns["1w"] != null && (
              <span className="port-sector-stat">1W: <span>{sector.returns["1w"] > 0 ? "+" : ""}{sector.returns["1w"].toFixed(2)}%</span></span>
            )}
            {sector.returns["1m"] != null && (
              <span className="port-sector-stat">1M: <span>{sector.returns["1m"] > 0 ? "+" : ""}{sector.returns["1m"].toFixed(2)}%</span></span>
            )}
            {sector.aiScore != null && (
              <span className="port-sector-stat">AI Score: <span>{sector.aiScore}</span></span>
            )}
            {sector.aiAction && (
              <span className={`port-sector-badge ${badge}`}>{badgeLabel}</span>
            )}
          </div>
        )}
      </div>
    </button>
  );
}


export function PortfolioClient({ initialWatchlist, gainers, losers, sectorQuotesAsOf = null, sectorPartial = false }: Props) {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(initialWatchlist);
  const [tickerInput, setTickerInput] = useState("");
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);

  const [healthStatus, setHealthStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [healthText, setHealthText] = useState("");
  const [healthError, setHealthError] = useState("");
  // Whether the AI narrative was grounded in a real gcp3 score, or degraded to
  // "no portfolio data" — surfaced rather than only logged (concept-graceful-degradation).
  const [healthGrounded, setHealthGrounded] = useState(true);

  // Portfolio Health Score — the numeric score from /api/portfolio/health,
  // distinct from the AI narrative health-ai panel above. Previously fetched
  // by nothing: the audit found this button permanently disabled and the
  // result never rendered.
  const [scoreStatus, setScoreStatus] = useState<"idle" | "loading" | "ok" | "empty" | "error">("idle");
  const [score, setScore] = useState<PortfolioHealth | null>(null);
  const [scoreError, setScoreError] = useState("");
  // Which engine produced the score. gcp3's /api/portfolio/health has never
  // been deployed, so in practice this is "local" — the portal's own
  // ticker_cards engine. Shown rather than hidden: a score computed from a
  // different engine than the user expects is exactly the kind of silent
  // substitution that made the original outage invisible for 11 days.
  const [scoreSource, setScoreSource] = useState<"upstream" | "local">("upstream");

  // A seeded watchlist can be ~1000 rows; rendering all of them on mount makes
  // the page unusable for the one thing it is for. Show a window, filter, and
  // let the full list be opted into.
  const [watchFilter, setWatchFilter] = useState("");
  const [showAllWatch, setShowAllWatch] = useState(false);

  const runScoreCheck = useCallback(async () => {
    setScoreStatus("loading");
    setScoreError("");
    try {
      const res = await fetch("/api/portfolio/health");
      // 204 = watchlist is empty — never let this render as an error, and
      // never let the server fall back to gcp3's generic default portfolio.
      if (res.status === 204) {
        setScoreStatus("empty");
        return;
      }
      if (!res.ok) {
        setScoreStatus("error");
        // Distinct strings per cause. Three different faults all rendering
        // "Health score unavailable" is what defeated debugging last time.
        setScoreError("Health score unavailable: could not load signal data. Try again shortly.");
        return;
      }
      const data: unknown = await res.json();
      if (!isPortfolioHealth(data)) {
        setScoreStatus("error");
        setScoreError("Health score came back in an unexpected shape — this is a bug, not a market condition.");
        return;
      }
      setScoreSource(res.headers.get("X-Portfolio-Health-Source") === "local" ? "local" : "upstream");
      setScore(data);
      setScoreStatus("ok");
    } catch {
      setScoreStatus("error");
      setScoreError("Network error — could not load health score.");
    }
  }, []);

  // Portfolio Suggestions — /api/portfolio/suggestions existed but nothing
  // called it from the UI. Fetched alongside the score check.
  const [suggestions, setSuggestions] = useState<OptimizerSuggestion[] | null>(null);
  const [suggestionsStatus, setSuggestionsStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSuggestionsStatus("loading");
    fetch("/api/portfolio/suggestions")
      .then(res => {
        if (!res.ok) throw new Error("Failed to fetch suggestions");
        return res.json();
      })
      .then((data: OptimizerSuggestion[]) => {
        setSuggestions(data);
        setSuggestionsStatus("ok");
      })
      .catch(() => setSuggestionsStatus("error"));
  }, []);

  interface ImportSummary {
    added: string[];
    skipped: { already_present: number; unknown_symbol: number; invalid: number; crypto_unsupported: number };
    rejectedSample: string[];
  }
  const [csvTickers, setCsvTickers] = useState<string[] | null>(null);
  const [csvUnsupported, setCsvUnsupported] = useState<{ inputRows: number; unsupportedRows: number; unsupportedUnique: number } | null>(null);
  const [csvPreview, setCsvPreview] = useState<ImportSummary | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvMessage, setCsvMessage] = useState("");

  const csvSelection = useRef(0);

  async function postImport(tickers: string[], dryRun: boolean, selection = csvSelection.current): Promise<ImportSummary | null> {
    const res = await fetch("/api/portfolio/watchlist/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tickers, dryRun }),
    });
    const payload = await res.json().catch(() => null);
    if (selection !== csvSelection.current) return null;
    if (!dryRun && res.status >= 500) { setCsvMessage("Import result unknown. The server may have saved these tickers. Reload your watchlist before trying again."); return null; }
    const error = getCsvImportResponseError(res.status, payload?.error);
    if (error) { setCsvMessage(error); return null; }
    if (!payload) { setCsvMessage(dryRun ? "Preview returned an unreadable response. Nothing was saved." : "Import result unknown. The server may have saved these tickers. Reload your watchlist before trying again."); return null; }
    return payload as ImportSummary;
  }

  async function onCsvSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const selection = ++csvSelection.current;
    const file = e.target.files?.[0];
    e.target.value = "";
    setCsvBusy(false);
    setCsvPreview(null);
    setCsvUnsupported(null);
    setCsvTickers(null);
    setCsvMessage("");
    if (!file) return;
    const sizeError = getCsvFileSizeError(file.size);
    if (sizeError) { setCsvMessage(sizeError); return; }
    let source: string;
    try { source = await file.text(); } catch {
      if (selection === csvSelection.current) setCsvMessage("Could not read file. Nothing was saved.");
      return;
    }
    if (selection !== csvSelection.current) return;
    const { tickers, error: csvError } = parseTickerCsvChecked(source);
    if (csvError) { setCsvMessage(csvError); return; }
    if (tickers.length === 0) { setCsvMessage("No tickers found in that file."); return; }
    const rowError = getCsvRowCountError(tickers.length);
    if (rowError) { setCsvMessage(rowError); return; }
    const prepared = prepareCsvSymbolPreview(tickers);
    setCsvUnsupported(prepared);
    if (prepared.tickers.length === 0) {
      setCsvMessage("No supported stock/ETF symbol rows. Nothing was saved.");
      return;
    }
    setCsvBusy(true);
    try {
      const preview = await postImport(prepared.tickers, true, selection);
      if (selection !== csvSelection.current) return;
      if (preview) { setCsvTickers(prepared.tickers); setCsvPreview(preview); }
    } catch {
      if (selection === csvSelection.current) setCsvMessage("Network error — could not read file.");
    } finally {
      if (selection === csvSelection.current) setCsvBusy(false);
    }
  }

  async function confirmCsvImport() {
    if (!csvTickers) return;
    setCsvBusy(true);
    try {
      const done = await postImport(csvTickers, false);
      if (!done) return;
      const now = new Date().toISOString();
      setWatchlist(w => [...w, ...done.added.map(ticker => ({ ticker, addedAt: now }))]);
      setCsvMessage(`Added ${done.added.length} ticker${done.added.length === 1 ? "" : "s"}.`);
      setCsvTickers(null);
      setCsvPreview(null);
      setCsvUnsupported(null);
    } catch {
      setCsvMessage("Import result unknown. The server may have saved these tickers. Reload your watchlist before trying again.");
    } finally {
      setCsvBusy(false);
    }
  }

  async function addTicker() {
    const ticker = tickerInput.trim().toUpperCase();
    if (!ticker) return;
    setAdding(true);
    setAddError("");
    try {
      const res = await fetch("/api/portfolio/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker }),
      });
      if (res.status === 409) { setAddError(`${ticker} is already in your watchlist.`); return; }
      if (!res.ok) { setAddError("Failed to add ticker."); return; }
      const item = await res.json() as WatchlistItem;
      setWatchlist(w => [...w, item]);
      setTickerInput("");
    } catch {
      setAddError("Network error — could not add ticker.");
    } finally {
      setAdding(false);
    }
  }

  async function removeTicker(ticker: string) {
    const res = await fetch(`/api/portfolio/watchlist/${encodeURIComponent(ticker)}`, { method: "DELETE" });
    if (res.ok) setWatchlist(w => w.filter(i => i.ticker !== ticker));
  }

  async function runHealthCheck() {
    if (healthStatus === "loading") return;
    setHealthStatus("loading");
    setHealthText("");
    setHealthError("");
    setHealthGrounded(true);
    try {
      const res = await fetch("/api/portfolio/health-ai", {
        method: "POST",
        headers: { "Accept": "text/event-stream, application/json" },
      });
      if (res.status === 403) {
        setHealthStatus("error");
        setHealthError("Pro feature — upgrade to run a health check.");
        return;
      }
      if (!res.ok) {
        setHealthStatus("error");
        // The API says *why* a check failed (error code +, since the 2026-12-08
        // production failure that surfaced only "try again shortly", a reason
        // on 503s). Map it to copy that names the cause so the user knows
        // whether to retry, wait for the daily reset, or report a config issue.
        let code = "";
        let reason = "";
        try {
          const body = await res.json();
          code = typeof body?.error === "string" ? body.error : "";
          reason = typeof body?.reason === "string" ? body.reason : "";
        } catch { /* non-JSON error body — fall through to generic copy */ }
        setHealthError(healthCheckErrorCopy(res.status, code, reason));
        return;
      }
      const contentType = res.headers.get("content-type") ?? "";
      let finalText = "";
      if (contentType.includes("text/event-stream")) {
        setHealthGrounded(res.headers.get("X-Portfolio-Health-Grounded") !== "false");
        await consumeSSE(res, (_delta, accumulated) => { finalText = accumulated; setHealthText(accumulated); });
      } else {
        const data = await res.json();
        finalText = data.answer ?? "";
        setHealthGrounded(data.grounded !== false);
        setHealthText(finalText);
      }
      if (!finalText) {
        setHealthStatus("error");
        setHealthError("Health check returned empty — try again.");
      } else {
        setHealthStatus("ok");
      }
    } catch (err) {
      setHealthStatus("error");
      setHealthError(err instanceof Error ? err.message : "Failed.");
    }
  }

  const filteredWatchlist = watchFilter
    ? watchlist.filter(i => i.ticker.includes(watchFilter))
    : watchlist;
  const visibleWatchlist = showAllWatch
    ? filteredWatchlist
    : filteredWatchlist.slice(0, WATCHLIST_WINDOW);
  const hiddenWatchCount = filteredWatchlist.length - visibleWatchlist.length;

  const allSectors = [
    ...gainers.map(s => ({ ...s, type: "gainer" as const })),
    ...losers.map(s => ({ ...s, type: "loser" as const })),
  ];

  return (
    <div className="port-body">
      <HoldingsCsvReview />
      {/* Watchlist */}
      <div className="port-panel">
        <p className="port-panel-title">Watchlist</p>
        <div className="port-watch-add">
          <input
            className="port-watch-input"
            placeholder="Add ticker (e.g. AAPL)"
            value={tickerInput}
            onChange={e => setTickerInput(e.target.value.toUpperCase())}
            onKeyDown={e => { if (e.key === "Enter") addTicker(); }}
            maxLength={10}
          />
          <button className="port-watch-btn" onClick={addTicker} disabled={adding || !tickerInput.trim()}>
            + Add
          </button>
        </div>
        {addError && <p className="port-watch-error">{addError}</p>}
        <div className="port-watch-add">
          <label className="port-watch-btn" style={{ cursor: csvBusy ? "wait" : "pointer" }}>
            Import CSV
            <input type="file" accept=".csv,text/csv" onChange={onCsvSelected} disabled={csvBusy} hidden />
          </label>
        </div>
        {csvUnsupported && csvUnsupported.unsupportedRows > 0 && (
          <p className="port-watch-empty" role="status">
            {csvUnsupported.inputRows} input rows. {csvUnsupported.unsupportedRows} unsupported rows ({csvUnsupported.unsupportedUnique} distinct values) are excluded from this symbol-only preview. Option contracts and other unsupported values are not converted into stock symbols. No holdings have been imported.
          </p>
        )}
        {csvPreview && (
          <div>
            <p className="port-watch-empty">Symbols only. Quantities, purchase dates, cost basis and market values are not imported. Existing watchlist entries are kept.</p>
            <p className="port-watch-empty">
              Will add {csvPreview.added.length} · {csvPreview.skipped.already_present} already on your list ·{" "}
              {csvPreview.skipped.unknown_symbol + csvPreview.skipped.invalid + csvPreview.skipped.crypto_unsupported} server-rejected symbols (unsupported input rows are counted above)
              {csvPreview.rejectedSample.length > 0 && ` (e.g. ${csvPreview.rejectedSample.slice(0, 5).join(", ")})`}
            </p>
            <button className="port-watch-btn" onClick={confirmCsvImport} disabled={csvBusy || csvPreview.added.length === 0}>
              Confirm symbols-only import
            </button>
          </div>
        )}
        {csvMessage && <p className="port-watch-error">{csvMessage}</p>}
        {watchlist.length === 0 ? (
          <p className="port-watch-empty">No tickers yet — add one above.</p>
        ) : (
          <>
            {watchlist.length > WATCHLIST_WINDOW && (
              <input
                className="port-watch-input"
                style={{ width: "100%", marginBottom: "8px" }}
                placeholder={`Filter ${watchlist.length} tickers…`}
                value={watchFilter}
                onChange={e => setWatchFilter(e.target.value.toUpperCase())}
                aria-label="Filter watchlist"
              />
            )}
            <div className="port-watch-list">
              {visibleWatchlist.map(item => (
                <div key={item.ticker} className="port-watch-item">
                  <span className="port-watch-ticker">{item.ticker}</span>
                  <span className="port-watch-date">added {new Date(item.addedAt).toLocaleDateString()}</span>
                  <button className="port-watch-remove" onClick={() => removeTicker(item.ticker)} aria-label={`Remove ${item.ticker} from watchlist`}>✕</button>
                </div>
              ))}
            </div>
            {filteredWatchlist.length === 0 && (
              <p className="port-watch-empty">No watchlist ticker matches “{watchFilter}”.</p>
            )}
            {hiddenWatchCount > 0 && (
              <button className="port-health-regen" onClick={() => setShowAllWatch(true)}>
                Show all {filteredWatchlist.length} ({hiddenWatchCount} more)
              </button>
            )}
          </>
        )}
      </div>

      {/* Portfolio Health Score — numeric score from /api/portfolio/health */}
      <div className="port-panel">
        <p className="port-panel-title">Portfolio Health Score</p>
        {scoreStatus === "idle" && (
          <button className="port-health-btn" onClick={runScoreCheck}>
            Run health score
          </button>
        )}
        {scoreStatus === "loading" && (
          <button className="port-health-btn" disabled>Analyzing…</button>
        )}
        {scoreStatus === "ok" && score && (
          <div className="port-health-result">
            {score.score === null ? <p className="port-health-text"><strong>{score.gradeStatus === "provisional" ? "Provisional: no grade yet" : "Insufficient evidence to grade"}</strong></p> : (
            <div style={{ display: "flex", alignItems: "baseline", gap: "10px", marginBottom: "8px" }}>
              <span style={{ fontSize: "2rem", fontWeight: 900 }}>{score.score}</span>
              <span style={{ fontSize: "1.1rem", fontWeight: 700, color: "var(--cyan)" }}>Grade {score.grade}</span>
            </div>
            )}
            {scoreSource === "upstream" && <p className="port-health-source">Source: upstream portfolio service. Input coverage and bar dates are not verified here.</p>}
            {scoreSource === "local" && (
              <p className="port-health-source">
                Rules-based watchlist score, not a risk score for your actual holdings. It does not see position weights or sector overlap.
              </p>
            )}
            {score.summary && <p className="port-health-text">{score.summary}</p>}
            {score.diagnostics && (
              <dl className="port-evidence" aria-label="Watchlist evidence">
                <div><dt>Names with cards</dt><dd>{score.diagnostics.covered} of {score.diagnostics.requested} names</dd></div>
                <div><dt>Latest final bars</dt><dd>{score.diagnostics.freshFinal} of {score.diagnostics.covered} covered names (latest completed NYSE session)</dd></div>
                <div><dt>Data gaps</dt><dd>{score.diagnostics.stale} older than latest completed session · {score.diagnostics.partial} partial · {score.diagnostics.undated} without a valid date</dd></div>
                <div><dt>Bar dates</dt><dd>{score.diagnostics.oldestBar ?? "Unknown"}{score.diagnostics.oldestBar !== score.diagnostics.latestBar ? ` to ${score.diagnostics.latestBar}` : ""}</dd></div>
                <div><dt>Mean card quality</dt><dd>{score.diagnostics.meanQualityPct === null ? "Not measured" : `${score.diagnostics.meanQualityPct}% (input quality, not forecast confidence)`}</dd></div>
                <div><dt>Observed actions</dt><dd>{score.diagnostics.buy} BUY · {score.diagnostics.hold} HOLD · {score.diagnostics.sell} SELL across all cards, including partials</dd></div>
                <div><dt>High volatility signal</dt><dd>{score.diagnostics.volatilityKnown ? `${score.diagnostics.highVolatility} of ${score.diagnostics.volatilityKnown} measured names` : "Not measured"}</dd></div>
              </dl>
            )}
            {score.factors.some(f => f.name !== "Signal coverage") && (
              <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "6px" }}>
                {score.factors.filter(f => f.name !== "Signal coverage").map(f => (
                  <div key={f.name} style={{ display: "flex", justifyContent: "space-between", fontSize: ".82rem" }}>
                    <span>{f.name}<small className="port-factor-detail">{f.description}</small></span>
                    <span className={f.impact === "positive" ? "port-sector-change--up" : f.impact === "negative" ? "port-sector-change--down" : ""}>
                      {f.name === "Signal freshness" && score.diagnostics && score.diagnostics.undated === score.diagnostics.covered ? "Not measured" : `${f.score}/100`}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <button className="port-health-regen" onClick={runScoreCheck}>↺ Refresh</button>
          </div>
        )}
        {scoreStatus === "empty" && (
          <p className="port-score-empty">Add tickers to your watchlist to get your health score.</p>
        )}
        {scoreStatus === "error" && (
          <>
            <p className="port-health-error">{scoreError}</p>
            <button className="port-health-regen" onClick={runScoreCheck}>Try again</button>
          </>
        )}
      </div>

      {/* Portfolio Suggestions — /api/portfolio/suggestions, previously unwired */}
      <div className="port-panel">
        <p className="port-panel-title">Optimizer Suggestions</p>
        {suggestionsStatus === "loading" && (
          <p className="port-health-loading">Loading suggestions…</p>
        )}
        {suggestionsStatus === "error" && (
          <p className="port-health-error">Suggestions unavailable — try again shortly.</p>
        )}
        {suggestionsStatus === "ok" && suggestions && suggestions.length === 0 && (
          // The copy must not blame an empty watchlist when the watchlist has
          // names: empty here means every name sat between the buy and sell
          // thresholds (or the engine doesn't cover it yet).
          <p className="port-suggestions-empty">
            {watchlist.length === 0
              ? "Add tickers to your watchlist to get suggestions."
              : "No eligible BUY or SELL signals available for this watchlist."}
          </p>
        )}
        {suggestionsStatus === "ok" && suggestions && suggestions.length > 0 && (
          <div className="port-watch-list">
            {suggestions.map(s => (
              <div key={s.id} className="port-watch-item" style={{ alignItems: "flex-start", flexDirection: "column", gap: "4px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
                  <span className="port-watch-ticker">{s.provenance === "upstream" ? `Unverified upstream item${s.ticker ? ` · ${s.ticker}` : ""}` : s.title}</span>
                  <span className={`port-sector-badge ${s.priority === "high" ? "port-sector-badge--sell" : s.priority === "low" ? "port-sector-badge--hold" : "port-sector-badge--buy"}`}>
                    {s.provenance === "upstream" ? "unverified" : s.priority}
                  </span>
                </div>
                {s.provenance !== "upstream" && <p className="port-suggestion-rationale">{s.rationale}</p>}
                {s.evidence ? (
                  <dl className="port-evidence" aria-label={`Signal evidence for ${s.ticker ?? s.title}`}>
                    <div><dt>Source</dt><dd>NWF short-horizon signal card{ s.evidence.source ? ` · ${s.evidence.source}` : " · producer not reported" }</dd></div>
                    <div><dt>Market data</dt><dd>{s.evidence.barDate ?? "Date not reported"}{s.evidence.isFinal === false ? " · intraday / partial" : s.evidence.isFinal === true ? " · final bar" : ""}</dd></div>
                    {s.evidence.observedAt && <div><dt>Observed</dt><dd><time dateTime={s.evidence.observedAt}>{s.evidence.observedAt.replace("T", " ").replace(/(?:\.\d+)?Z$/, " UTC")}</time></dd></div>}
                    <div><dt>Signal</dt><dd>{s.evidence.action} · {s.evidence.score} on the −100 to +100 scale</dd></div>
                    <div><dt>Drivers</dt><dd>{s.evidence.signals.length ? s.evidence.signals.join(" · ") : "Individual drivers not available"}</dd></div>
                    <div><dt>Card quality</dt><dd>{s.evidence.dataQualityPct}%{s.evidence.missingFields.length ? ` · missing ${s.evidence.missingFields.join(", ")}` : ""}{s.evidence.scoreVersion ? ` · ${s.evidence.scoreVersion}` : ""}</dd></div>
                  </dl>
                ) : s.provenance === "breadth" ? <p className="port-suggestion-rationale">Source: watchlist count. No market data was used.</p>
                  : <p className="port-suggestion-rationale">{s.provenance === "upstream" ? "Source: upstream portfolio service." : "Source not reported."} No verified bar date or drivers; not shown as a current signal.</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI Health Check */}
      <div className="port-panel">
        <p className="port-panel-title">Portfolio Health Check · AI</p>
        {healthStatus === "idle" && (
          <button className="port-health-btn" onClick={runHealthCheck}>
            ✦ Run AI health check
          </button>
        )}
        {healthStatus === "loading" && (
          <>
            <button className="port-health-btn" disabled>Analyzing…</button>
            {healthText ? (
              <div className="port-health-result">
                <p className="port-health-label">Health Check · T2 Council</p>
                <p className="port-health-text">{healthText}</p>
              </div>
            ) : (
              <p className="port-health-loading" style={{ marginTop: "10px" }}>Council is reviewing your portfolio…</p>
            )}
          </>
        )}
        {healthStatus === "ok" && healthText && (
          <div className="port-health-result">
            <p className="port-health-label">Health Check · T2 Council</p>
            {!healthGrounded && (
              <p className="port-health-error" style={{ fontSize: ".8rem" }}>
                ⚠︎ Based on general knowledge — your portfolio score was unavailable for this check.
              </p>
            )}
            <p className="port-health-text">{healthText}</p>
            <button className="port-health-regen" onClick={() => setHealthStatus("idle")}>↺ Run again</button>
          </div>
        )}
        {healthStatus === "error" && (
          <>
            <p className="port-health-error">{healthError}</p>
            <button className="port-health-regen" onClick={() => setHealthStatus("idle")}>Try again</button>
          </>
        )}
      </div>

      {/* Sector Rotation */}
      {allSectors.length > 0 && (
        <div className="port-panel" style={{ gridColumn: "1 / -1" }}>
          <p className="port-panel-title">Sector Rotation · Today</p>
          {sectorQuotesAsOf && (
            <p className="port-sector-asof" style={{ fontSize: ".72rem", color: "var(--muted)", margin: "-4px 0 8px" }}>
              Quotes as of {sectorQuotesAsOf}{sectorPartial ? " · some industries unavailable" : ""}
            </p>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div>
              <p style={{ fontSize: ".72rem", fontWeight: 700, color: "var(--green)", textTransform: "uppercase", marginBottom: "8px" }}>Top Gainers</p>
              <div className="port-sector-list">
                {gainers.map(s => <SectorRow key={s.name} sector={s} />)}
              </div>
            </div>
            <div>
              <p style={{ fontSize: ".72rem", fontWeight: 700, color: "var(--red)", textTransform: "uppercase", marginBottom: "8px" }}>Top Laggards</p>
              <div className="port-sector-list">
                {losers.map(s => <SectorRow key={s.name} sector={s} />)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
