import type { AiChainFailureReason } from "@/lib/openrouter";

/** Client-side counterpart to the API routes' error codes and
 *  classifyChainFailure reasons: turns `{ error, reason, lastStatus }` from an
 *  AI route's failure body into copy that names the cause and what the user
 *  can do, instead of a raw "HTTP 503" or a bare "try again shortly" (the
 *  2026-12-08 outage showed exactly those while the whole free-model chain
 *  was down provider-side).
 *
 *  Returns "" when nothing specific applies, so each surface falls back to
 *  its own default phrasing. Upgrade-required is deliberately left to the
 *  callers — each surface phrases its own upgrade prompt. */
export function aiErrorCopy(opts: { status?: number; code?: string; reason?: string }): string {
  const { status = 0, code = "", reason = "" } = opts;
  if (code === "daily_limit_reached") return "Today's AI usage limit is reached — it resets at midnight UTC.";
  if (code === "rate_limit_exceeded") return "Too many requests in the last minute — wait a moment and try again.";
  if (code === "AI not configured" || code === "council_not_configured" || reason === "not_configured") {
    return "This AI feature isn't configured on this deployment.";
  }
  switch (reason as AiChainFailureReason) {
    case "provider_rate_limited":
      return "The AI provider is rate-limiting requests right now — try again in a few minutes.";
    case "provider_quota_exceeded":
      return "The AI provider's free quota is exhausted — try again later.";
    case "provider_rejected_key":
      return "The AI provider rejected this deployment's API key — this is a configuration issue, not something you did.";
    case "models_returned_empty":
      return "The AI models answered with empty responses — try again shortly.";
    case "models_unavailable":
      return "The configured AI models are unavailable right now — try again later.";
    case "provider_error":
      return "The AI provider is having an outage — try again shortly.";
    case "timed_out":
      return "No AI model answered in time — the free models are busy, try again shortly.";
    default:
      break;
  }
  if (status === 429) return "Too many requests — wait a moment and try again.";
  return "";
}
