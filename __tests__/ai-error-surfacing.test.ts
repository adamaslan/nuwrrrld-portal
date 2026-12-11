import { describe, expect, it } from "vitest";
import { classifyChainFailure, aiUnavailableBody } from "@/lib/openrouter";
import { aiErrorCopy } from "@/lib/ai-error-copy";

// The 2026-12-08 production outage took down every model-powered feature at
// once (Nu AI showed a raw "HTTP 503"; brief, signal chat and the portfolio
// health check showed "try again shortly") while the cause was provider-side.
// These pin the route-side classification and the client-side copy so a
// repeat outage tells the user what is actually wrong.

describe("classifyChainFailure", () => {
  it("maps a chain-walk 429 to provider_rate_limited with the status", () => {
    expect(classifyChainFailure(new Error("OpenRouter 429: all models in chain failed"))).toEqual({
      reason: "provider_rate_limited",
      lastStatus: 429,
    });
  });

  it("maps 402 to provider_quota_exceeded", () => {
    expect(classifyChainFailure(new Error("OpenRouter 402: all models in chain failed")).reason).toBe("provider_quota_exceeded");
  });

  it("maps 401 and 403 to provider_rejected_key", () => {
    expect(classifyChainFailure(new Error("OpenRouter 401: all models in chain failed")).reason).toBe("provider_rejected_key");
    expect(classifyChainFailure(new Error("OpenRouter 403: all models in chain failed")).reason).toBe("provider_rejected_key");
  });

  it("maps retired-model 404/400 to models_unavailable", () => {
    expect(classifyChainFailure(new Error("OpenRouter 404: all models in chain failed")).reason).toBe("models_unavailable");
    expect(classifyChainFailure(new Error("OpenRouter 400: all models in chain failed")).reason).toBe("models_unavailable");
  });

  it("maps upstream 5xx to provider_error", () => {
    expect(classifyChainFailure(new Error("OpenRouter 502: all models in chain failed")).reason).toBe("provider_error");
  });

  it("maps the empty-completion walk to models_returned_empty", () => {
    expect(classifyChainFailure(new Error("OpenRouter: all models in chain returned empty completions")).reason).toBe("models_returned_empty");
  });

  it("maps an AbortError to timed_out", () => {
    expect(classifyChainFailure(new DOMException("Aborted", "AbortError"))).toEqual({ reason: "timed_out", lastStatus: null });
  });

  it("maps a missing API key to not_configured", () => {
    expect(classifyChainFailure(new Error("OPENROUTER_API_KEY not set")).reason).toBe("not_configured");
  });

  it("falls back to unknown with no status for anything else", () => {
    expect(classifyChainFailure(new Error("socket hang up"))).toEqual({ reason: "unknown", lastStatus: null });
    expect(classifyChainFailure("nope")).toEqual({ reason: "unknown", lastStatus: null });
  });
});

describe("aiUnavailableBody", () => {
  it("keeps the error code stable and adds reason and lastStatus", () => {
    expect(aiUnavailableBody(new Error("OpenRouter 429: all models in chain failed"))).toEqual({
      error: "AI unavailable",
      reason: "provider_rate_limited",
      lastStatus: 429,
    });
  });

  it("omits lastStatus when none was observed", () => {
    const body = aiUnavailableBody(new Error("socket hang up"));
    expect(body).toEqual({ error: "AI unavailable", reason: "unknown" });
    expect("lastStatus" in body).toBe(false);
  });
});

describe("aiErrorCopy", () => {
  it("names the daily budget and its reset", () => {
    expect(aiErrorCopy({ status: 429, code: "daily_limit_reached" })).toMatch(/resets at midnight UTC/);
  });

  it("names provider rate-limiting from the reason", () => {
    expect(aiErrorCopy({ status: 503, code: "AI unavailable", reason: "provider_rate_limited" })).toMatch(/rate-limiting/i);
  });

  it("names exhausted provider quota", () => {
    expect(aiErrorCopy({ status: 503, reason: "provider_quota_exceeded" })).toMatch(/quota is exhausted/i);
  });

  it("names a rejected key as a config issue, not user fault", () => {
    expect(aiErrorCopy({ status: 503, reason: "provider_rejected_key" })).toMatch(/configuration issue/);
  });

  it("names a chain timeout as busy free models", () => {
    expect(aiErrorCopy({ status: 503, reason: "timed_out" })).toMatch(/free models are busy/i);
  });

  it("treats not_configured like the not-configured codes", () => {
    expect(aiErrorCopy({ status: 503, reason: "not_configured" })).toMatch(/isn't configured/);
    expect(aiErrorCopy({ status: 503, code: "AI not configured" })).toMatch(/isn't configured/);
  });

  it("gives a 429 fallback without a code", () => {
    expect(aiErrorCopy({ status: 429 })).toMatch(/Too many requests/);
  });

  it("returns empty for unrecognized failures so surfaces use their own default", () => {
    expect(aiErrorCopy({ status: 503, code: "AI unavailable", reason: "unknown" })).toBe("");
    expect(aiErrorCopy({ status: 500 })).toBe("");
  });
});
