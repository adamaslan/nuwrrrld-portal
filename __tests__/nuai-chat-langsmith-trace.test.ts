import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "langsmith";

// Synthetic only: provider and signal-backend transport are intercepted, the
// LangSmith client is intercepted, and no real key, prompt or ticker is used.
type Sanitizer = { prepareRunCreateOrUpdateInputs(run: Record<string, unknown>): Promise<Record<string, unknown>> };

describe("AI chat paths with opt-in LangSmith tracing and intercepted transport", () => {
  const sent: Record<string, unknown>[] = [];
  beforeEach(() => {
    vi.resetModules(); sent.length = 0;
    vi.stubEnv("NWF_LANGSMITH_TRACING", "true");
    vi.stubEnv("LANGSMITH_API_KEY", "synthetic-trace-key");
    vi.stubEnv("LANGSMITH_API_URL", "http://127.0.0.1:1");
    vi.stubEnv("OPENROUTER_API_KEY", "synthetic-provider-key");
    vi.stubEnv("MCP_BACKEND_URL", "http://synthetic-backend.invalid");
    vi.spyOn(Client.prototype, "createRun").mockImplementation(async function (this: Client, run) {
      sent.push(await (this as unknown as Sanitizer).prepareRunCreateOrUpdateInputs(run as unknown as Record<string, unknown>));
    });
    vi.spyOn(Client.prototype, "updateRun").mockImplementation(async function (this: Client, _id, run) {
      sent.push(await (this as unknown as Sanitizer).prepareRunCreateOrUpdateInputs(run as unknown as Record<string, unknown>));
    });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  function transport() {
    const fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.startsWith("http://synthetic-backend.invalid/signals/")) {
        return new Response(JSON.stringify({ signals: { "1D": { direction: "up", confidence: 0.6 } } }), { status: 200 });
      }
      if (u.endsWith("/chat/completions")) {
        return new Response(JSON.stringify({ choices: [{ message: { content: "SYNTHETIC_PRIVATE_ANSWER" }, finish_reason: "stop" }] }), { status: 200 });
      }
      throw new Error("Unexpected network destination");
    });
    vi.stubGlobal("fetch", fetch); return fetch;
  }

  it("per-ticker signal chat is traced as a seat run with a content-free model attempt", async () => {
    const fetch = transport();
    const { localSignalChat } = await import("../lib/signal-chat-local");
    const out = await localSignalChat("SYNTH", "SYNTHETIC_PRIVATE_PROMPT");
    expect(out.answer).toBe("SYNTHETIC_PRIVATE_ANSWER");
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(sent.some(r => "outputs" in r)).toBe(true));
    const names = sent.map(r => r.name).filter(Boolean);
    expect(names).toContain("council.run_seat");
    expect(names).toContain("council.model_attempt");
    const payload = JSON.stringify(sent);
    for (const s of ["SYNTHETIC_PRIVATE_PROMPT", "SYNTHETIC_PRIVATE_ANSWER", "synthetic-provider-key", "SYNTH"])
      expect(payload).not.toContain(s);
  });

  function nuaiMocks() {
    vi.doMock("@clerk/nextjs/server", () => ({
      auth: async () => ({ userId: "synthetic-user" }),
      currentUser: async () => ({ publicMetadata: {} }),
    }));
    vi.doMock("@/lib/subscription", () => ({ hasEntitlement: () => true }));
    vi.doMock("@/lib/subscription-admin-server", () => ({
      parseSubscriptionWithPendingBeta: async () => ({ tier: "pro" }),
    }));
    vi.doMock("@/lib/nuai-db", () => ({ getUsedTokensToday: async () => 0, addTokenUsage: async () => {} }));
    vi.doMock("@/lib/watchlist-store", () => ({ getWatchlist: async () => [] }));
    vi.doMock("@/lib/digest-cache", () => ({ getOrFetchDigest: async () => null }));
    vi.doMock("@/lib/shared/signal-lookup", () => ({ fetchTickerSignalBrief: async () => null }));
  }

  async function callNuai() {
    const fetch = vi.fn(async () => new Response(
      'data: {"choices":[{"delta":{"content":"SYNTHETIC_PRIVATE_ANSWER"}}]}\n\ndata: [DONE]\n\n', { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    nuaiMocks();
    const { POST } = await import("../app/api/nuai/route");
    const req = new Request("http://localhost/api/nuai", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "SYNTHETIC_PRIVATE_PROMPT" }] }),
    });
    const res = await POST(req as never);
    return { res, fetch };
  }

  it("Nu AI chat route emits a content-free nuai-chat run when tracing is on", async () => {
    const { res, fetch } = await callNuai();
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(sent.some(r => r.name === "nuai.chat")).toBe(true));
    expect(sent.some(r => r.name === "council.run_seat")).toBe(false);
    expect(JSON.stringify(sent)).toContain("nuai-chat");
    const payload = JSON.stringify(sent);
    for (const s of ["SYNTHETIC_PRIVATE_PROMPT", "SYNTHETIC_PRIVATE_ANSWER", "synthetic-provider-key", "synthetic-user"])
      expect(payload).not.toContain(s);
  });

  it("Nu AI chat route emits no LangSmith runs when tracing is off (default)", async () => {
    vi.stubEnv("NWF_LANGSMITH_TRACING", "");
    const { res } = await callNuai();
    expect(res.status).toBe(200);
    await new Promise(r => setTimeout(r, 50));
    expect(sent).toHaveLength(0);
  });
});
