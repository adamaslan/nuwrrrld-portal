"use client";

import { useState } from "react";
import { councilErrorMessage } from "@/lib/shared/councilErrors";

export interface DebateSeat {
  seat: string;
  answer: string;
  critique: string | null;
  model: string;
}

export interface DebateVerdict {
  direction: "bullish" | "bearish" | "neutral" | null;
  confidence: "low" | "medium" | "high" | null;
  horizon: string | null;
  invalidation: string | null;
}

export interface DebateResult {
  sessionId: string | null;
  ticker: string | null;
  seats: DebateSeat[];
  degradedSeats: string[];
  synthesis: string;
  verdict: DebateVerdict;
  quota: { used: number; limit: number };
}

const SEAT_ROLES: Record<string, string> = {
  T1: "Short-term trader",
  T2: "Long-term investor",
  RISK: "Devil's advocate",
  MACRO: "Macro context",
  QUANT: "Data only",
};

/** Resolve a failed /api/council/deliberate response into one honest sentence. */
function deliberateErrorMessage(status: number, data: Record<string, unknown>): string {
  if (status === 429 || data.error === "quota_exceeded") {
    const used = typeof data.used === "number" ? data.used : null;
    const limit = typeof data.limit === "number" ? data.limit : null;
    return used !== null && limit !== null
      ? `Daily council limit reached (${used}/${limit}). It resets tomorrow.`
      : "Daily council limit reached. It resets tomorrow.";
  }
  if (data.error === "no_grounding") {
    const msg = typeof data.message === "string" ? data.message : null;
    return msg ?? "There is no stored data for that ticker yet, so the council has nothing to ground on.";
  }
  if (status === 503 && data.error === "Council synthesis unavailable") {
    // The route attempts a quota refund here, but the response does not
    // confirm whether it landed (refundQuota swallows DB errors), so the copy
    // makes no claim about the daily count.
    return "The Chair could not synthesize this run. Try again shortly.";
  }
  if (status === 503 && data.error === "Council not configured") {
    return councilErrorMessage("council_not_configured", status);
  }
  return councilErrorMessage(data.error, status);
}

export function CouncilDebateClient() {
  const [question, setQuestion] = useState("");
  const [ticker, setTicker] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DebateResult | null>(null);

  async function run() {
    if (loading || !question.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/council/deliberate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim(), ticker: ticker.trim() || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(deliberateErrorMessage(res.status, data as Record<string, unknown>));
        return;
      }
      setResult(data as DebateResult);
    } catch {
      setError("Network error. The debate did not complete; try again.");
    } finally {
      setLoading(false);
    }
  }

  const disagreeing = result?.seats.filter((s) => s.critique) ?? [];

  return (
    <div className="cd-root">
      <form
        className="cd-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label htmlFor="cd-question">Question</label>
        <textarea
          id="cd-question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Is NVDA a hold or a fold here?"
          rows={3}
          maxLength={1000}
        />
        <label htmlFor="cd-ticker">Ticker (optional)</label>
        <input
          id="cd-ticker"
          value={ticker}
          onChange={(e) => setTicker(e.target.value)}
          placeholder="NVDA"
          maxLength={10}
        />
        <button type="submit" disabled={loading || !question.trim()}>
          {loading ? "Debating…" : "Convene the council"}
        </button>
        {loading && (
          <p className="cd-wait" role="status">
            Five seats answer, then the Chair synthesizes. This can take a minute or two.
          </p>
        )}
      </form>

      {error && <p className="cd-error" role="alert">{error}</p>}

      {result && (
        <section className="cd-result" aria-label="Council debate">
          <h2>Round 1: each seat answers</h2>
          {result.seats.map((s) => (
            <article key={s.seat} className="cd-seat">
              <header>
                <strong>{s.seat}</strong>
                <span>{SEAT_ROLES[s.seat] ?? "Seat"}</span>
                <span className="cd-model">{s.model}</span>
              </header>
              <p>{s.answer}</p>
            </article>
          ))}
          {result.degradedSeats.length > 0 && (
            <p className="cd-note">
              No answer this run from: {result.degradedSeats.join(", ")}.
            </p>
          )}

          <h2>Round 2: where seats disagreed</h2>
          {disagreeing.length === 0 ? (
            <p className="cd-note">The seats that answered did not split on direction, so there was no round 2.</p>
          ) : (
            disagreeing.map((s) => (
              <article key={s.seat} className="cd-seat cd-seat--critique">
                <header>
                  <strong>{s.seat}</strong>
                  <span>pushes back</span>
                </header>
                <p>{s.critique}</p>
              </article>
            ))
          )}

          <h2>Chair synthesis</h2>
          <article className="cd-seat cd-seat--chair">
            <p>{result.synthesis}</p>
          </article>

          <h2>Verdict</h2>
          <dl className="cd-verdict">
            <dt>Direction</dt>
            <dd>{result.verdict.direction ?? "No clear majority"}</dd>
            <dt>Confidence</dt>
            <dd>{result.verdict.confidence ?? "n/a"}</dd>
            <dt>Horizon</dt>
            <dd>{result.verdict.horizon ?? "n/a"}</dd>
            <dt>Invalidation</dt>
            <dd>{result.verdict.invalidation ?? "n/a"}</dd>
          </dl>

          <p className="cd-foot">
            Today: {result.quota.used}/{result.quota.limit} council runs used.
            Informational only, not financial advice.
          </p>
        </section>
      )}
    </div>
  );
}
