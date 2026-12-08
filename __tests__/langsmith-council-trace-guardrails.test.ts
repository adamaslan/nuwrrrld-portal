import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "langsmith";

// Synthetic only: the LangSmith client is intercepted before transport and no
// real key, endpoint, prompt or ticker is used. These tests cover the trace
// guardrails: the daily run budget and the post-failure circuit breaker.
type Sanitizer = { prepareRunCreateOrUpdateInputs(run: Record<string, unknown>): Promise<Record<string, unknown>> };

describe("LangSmith trace guardrails", () => {
  const posted: Record<string, unknown>[] = [];
  let createRunCalls: number;
  let createRunSuccesses: number;
  let createRunFails: boolean;

  beforeEach(() => {
    vi.resetModules();
    posted.length = 0;
    createRunCalls = 0;
    createRunSuccesses = 0;
    createRunFails = false;
    vi.stubEnv("NWF_LANGSMITH_TRACING", "true");
    vi.stubEnv("LANGSMITH_API_KEY", "synthetic-trace-key");
    vi.stubEnv("LANGSMITH_API_URL", "http://127.0.0.1:1");
    vi.spyOn(Client.prototype, "createRun").mockImplementation(async function (this: Client, run) {
      createRunCalls += 1;
      if (createRunFails) throw new Error("synthetic trace transport down");
      posted.push(await (this as unknown as Sanitizer).prepareRunCreateOrUpdateInputs(run as unknown as Record<string, unknown>));
      createRunSuccesses += 1;
      return {} as never;
    });
    vi.spyOn(Client.prototype, "updateRun").mockImplementation(async function (this: Client, _id, run) {
      posted.push(await (this as unknown as Sanitizer).prepareRunCreateOrUpdateInputs(run as unknown as Record<string, unknown>));
      return {} as never;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  async function runTracedOnce() {
    const { traceCouncilRun } = await import("../lib/langsmith-council-trace");
    let operationCalls = 0;
    const out = await traceCouncilRun("nuai-chat", async () => {
      operationCalls += 1;
      return "synthetic-result";
    });
    return { out, operationCalls };
  }

  it("stops emitting runs once the daily run budget is exhausted, while operations still run", async () => {
    vi.stubEnv("NWF_LANGSMITH_MAX_RUNS_PER_DAY", "2");
    await runTracedOnce();
    await runTracedOnce();
    await vi.waitFor(() => expect(createRunSuccesses).toBeGreaterThanOrEqual(2));

    const callsBefore = createRunCalls;
    const third = await runTracedOnce();
    await new Promise((r) => setTimeout(r, 50));

    expect(third).toEqual({ out: "synthetic-result", operationCalls: 1 });
    expect(createRunCalls).toBe(callsBefore);
  });

  it("NWF_LANGSMITH_MAX_RUNS_PER_DAY=0 disables tracing without touching the operation", async () => {
    vi.stubEnv("NWF_LANGSMITH_MAX_RUNS_PER_DAY", "0");
    const result = await runTracedOnce();
    await new Promise((r) => setTimeout(r, 50));

    expect(result).toEqual({ out: "synthetic-result", operationCalls: 1 });
    expect(createRunCalls).toBe(0);
    expect(posted).toHaveLength(0);
  });

  it("opens a circuit after repeated trace-post failures and keeps serving operations untraced", async () => {
    createRunFails = true;
    await runTracedOnce();
    await runTracedOnce();
    await runTracedOnce();
    await vi.waitFor(() => expect(createRunCalls).toBeGreaterThanOrEqual(3));

    const callsBefore = createRunCalls;
    const fourth = await runTracedOnce();
    await new Promise((r) => setTimeout(r, 50));

    expect(fourth).toEqual({ out: "synthetic-result", operationCalls: 1 });
    expect(createRunCalls).toBe(callsBefore);
  });

  it("guardrail-blocked runs never leak content: no payloads are emitted at all", async () => {
    vi.stubEnv("NWF_LANGSMITH_MAX_RUNS_PER_DAY", "0");
    const { traceCouncilAttempt } = await import("../lib/langsmith-council-trace");
    const out = await traceCouncilAttempt(
      { seat: "s", model: "m", attempt: 1, primary: true, answerOnly: false },
      async () => ({ status: 200, data: "SYNTHETIC_PRIVATE_ANSWER" }),
    );
    await new Promise((r) => setTimeout(r, 50));

    expect(out).toEqual({ status: 200, data: "SYNTHETIC_PRIVATE_ANSWER" });
    expect(posted).toHaveLength(0);
    expect(JSON.stringify(posted)).not.toContain("SYNTHETIC_PRIVATE_ANSWER");
  });
});
