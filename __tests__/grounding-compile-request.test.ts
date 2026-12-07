import { readFileSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const compilerPath = fileURLToPath(new URL("../scripts/compile_grounding_pack.mjs", import.meta.url));
const source = readFileSync(compilerPath, "utf8");
const optionalModel = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";
const policySource = `export const FREE_MODEL_CHAIN = ['${optionalModel}'];
const OPTIONAL_REASONING_MODELS = new Set<string>(['${optionalModel}']);`;

// Execute the actual CLI functions without starting main, loading credentials,
// reading a database or contacting a provider. The policy source and fetch are
// explicit fixtures. This tests request behavior, not live provider recovery.
function compiler(fetchImpl: typeof fetch, model = optionalModel) {
  const executable = source
    .replace(/^import .*;\r?\n/gm, "")
    .replaceAll("import.meta.url", JSON.stringify(new URL("../scripts/compile_grounding_pack.mjs", import.meta.url).href));
  const mainCall = executable.lastIndexOf("\nmain().catch(");
  if (mainCall < 0) throw new Error("Compiler main boundary not found");
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const context = vm.createContext({
    URL, AbortController, Error, JSON, Map, Set,
    join, relative, extname, fileURLToPath,
    readFileSync: () => policySource,
    fetch: fetchImpl,
    setTimeout, clearTimeout,
    console: logger,
    process: { argv: ["node", compilerPath], env: { COMPILE_MODEL: model } },
  });
  vm.runInContext(executable.slice(0, mainCall), context);
  return {
    extract: () => vm.runInContext('extractRules("test-placeholder", { chunkId: "fixture-chunk", sourceFile: "fixture.md", body: "An ordinary fixture excerpt." })', context) as Promise<unknown[]>,
    failures: () => vm.runInContext("extractFailures", context) as number,
    logger,
  };
}

const response = (content = "[]", finishReason = "stop") => new Response(JSON.stringify({
  choices: [{ message: { content }, finish_reason: finishReason }],
}), { status: 200 });

afterEach(() => vi.useRealTimers());

describe("grounding compiler extraction request", () => {
  it("bounds output and disables only known optional reasoning in the actual request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response());
    const c = compiler(fetchMock);
    await c.extract();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: optionalModel, temperature: 0, max_tokens: 2048, reasoning: { enabled: false } });
    expect(c.failures()).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("completes an answer-only fixture that otherwise consumes the entire timeout reasoning", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      if (JSON.parse(init.body as string).reasoning?.enabled === false) return Promise.resolve(response());
      return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    });
    const c = compiler(fetchMock);
    const result = c.extract();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toEqual([]);
    expect(c.failures()).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not force a reasoning-disable parameter on unknown or mandatory-reasoning models", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response());
    const c = compiler(fetchMock, "fixture/mandatory-reasoning:free");
    await c.extract();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).not.toHaveProperty("reasoning");
    expect(body.model).toBe("fixture/mandatory-reasoning:free");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never marks a length-truncated response as successful, even when it contains a valid array", async () => {
    const c = compiler(vi.fn().mockResolvedValue(response("[]", "length")));
    expect(await c.extract()).toEqual([]);
    expect(c.failures()).toBe(1);
  });

  it("keeps genuine empty extraction successful", async () => {
    const c = compiler(vi.fn().mockResolvedValue(response()));
    expect(await c.extract()).toEqual([]);
    expect(c.failures()).toBe(0);
  });

  it("retains one bounded timeout attempt and a failed-extraction result without retry", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    const c = compiler(fetchMock);
    const result = c.extract();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toEqual([]);
    expect(c.failures()).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Nov 26 – Dec 4 2026: the chain head (a 550B model with hidden reasoning)
// timed out on every chunk for nine consecutive daily compiles while faster
// chain members answered in ~1.5s. Default runs now fall through the chain;
// an explicit COMPILE_MODEL is a pin and never falls through.
describe("grounding compiler model fall-through on repeated failures", () => {
  const slow = "fixture/slow-head:free";
  const fast = "fixture/fast-second:free";

  function chainCompiler(fetchImpl: typeof fetch, env: Record<string, string> = {}) {
    const executable = source
      .replace(/^import .*;\r?\n/gm, "")
      .replaceAll("import.meta.url", JSON.stringify(new URL("../scripts/compile_grounding_pack.mjs", import.meta.url).href));
    const mainCall = executable.lastIndexOf("\nmain().catch(");
    const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const context = vm.createContext({
      URL, AbortController, Error, JSON, Map, Set,
      join, relative, extname, fileURLToPath,
      readFileSync: () => `export const FREE_MODEL_CHAIN = ['${slow}', '${fast}'];`,
      fetch: fetchImpl,
      setTimeout, clearTimeout,
      console: logger,
      process: { argv: ["node", compilerPath], env },
    });
    vm.runInContext(executable.slice(0, mainCall), context);
    return {
      extract: (id: string) => vm.runInContext(`extractRules("test-placeholder", { chunkId: "${id}", sourceFile: "fixture.md", body: "An ordinary fixture excerpt." })`, context) as Promise<unknown[]>,
      failures: () => vm.runInContext("extractFailures", context) as number,
      calls: () => vm.runInContext("callsMade", context) as number,
      model: () => vm.runInContext("COMPILE_MODEL", context) as string,
      logger,
    };
  }

  // The slow model never answers before the abort; the fast one answers at once.
  const hangOnSlow = () => vi.fn().mockImplementation((_url: string, init: RequestInit) => {
    if (JSON.parse(init.body as string).model === fast) return Promise.resolve(response("[]"));
    return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  });

  it("moves to the next chain model on a failure and retries that chunk there", async () => {
    vi.useFakeTimers();
    const fetchMock = hangOnSlow();
    const c = chainCompiler(fetchMock);
    expect(c.model()).toBe(slow);

    const first = c.extract("chunk-1");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await first).toEqual([]);

    expect(c.model()).toBe(fast);
    expect(c.failures()).toBe(0); // the retry on the fast model answered, so chunk-1 is not a failure
    expect(c.calls()).toBe(1); // the retry is counted against the call budget
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).model).toBe(fast);
    expect(c.logger.warn).toHaveBeenCalledWith(expect.stringContaining(`[model-fallback] ${slow} -> ${fast}`));

    // A single remaining stuck chunk is exactly the case a threshold of 2 never recovered.
    const second = c.extract("chunk-2");
    expect(await second).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("never falls through when COMPILE_MODEL is set explicitly", async () => {
    vi.useFakeTimers();
    const fetchMock = hangOnSlow();
    const c = chainCompiler(fetchMock, { COMPILE_MODEL: slow });
    for (const id of ["a", "b", "c"]) {
      const p = c.extract(id);
      await vi.advanceTimersByTimeAsync(30_000);
      await p;
    }
    expect(c.model()).toBe(slow);
    expect(c.failures()).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("counts failures normally once the chain is exhausted", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    const c = chainCompiler(fetchMock);
    for (const id of ["a", "b", "c", "d", "e"]) {
      const p = c.extract(id);
      await vi.advanceTimersByTimeAsync(30_000 * 2);
      await p;
    }
    expect(c.model()).toBe(fast);
    expect(c.failures()).toBe(5); // every chunk fails; no infinite retry
    expect(fetchMock).toHaveBeenCalledTimes(6); // 5 chunks + one retry at the single switch
  });
});

describe("grounding compiler fall-through on non-timeout failures", () => {
  it("also falls through when the head hits the output cap", async () => {
    const slow = "fixture/slow-head:free";
    const fast = "fixture/fast-second:free";
    const executable = source
      .replace(/^import .*;\r?\n/gm, "")
      .replaceAll("import.meta.url", JSON.stringify(new URL("../scripts/compile_grounding_pack.mjs", import.meta.url).href));
    const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) =>
      Promise.resolve(JSON.parse(init.body as string).model === fast ? response("[]") : response("[{", "length")));
    const context = vm.createContext({
      URL, AbortController, Error, JSON, Map, Set, join, relative, extname, fileURLToPath,
      readFileSync: () => `export const FREE_MODEL_CHAIN = ['${slow}', '${fast}'];`,
      fetch: fetchMock, setTimeout, clearTimeout, console: logger,
      process: { argv: ["node", compilerPath], env: {} },
    });
    vm.runInContext(executable.slice(0, executable.lastIndexOf("\nmain().catch(")), context);
    const run = (id: string) => vm.runInContext(`extractRules("k", { chunkId: "${id}", sourceFile: "f.md", body: "x" })`, context);
    await run("a");
    await run("b");
    await run("c");
    expect(vm.runInContext("COMPILE_MODEL", context)).toBe(fast);
    expect(vm.runInContext("extractFailures", context)).toBe(0); // "a" was retried on fast; "b" and "c" ran on fast
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
