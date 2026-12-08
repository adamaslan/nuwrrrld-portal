import { Client } from "langsmith";
import { traceable } from "langsmith/traceable";

export type CouncilTraceContext = {
  seat: string;
  model: string;
  attempt: number;
  primary: boolean;
  answerOnly: boolean;
};

type AttemptResult = {
  status: number;
  data?: unknown;
};

let cachedClient: Client | null | undefined;

// --- Trace guardrails -------------------------------------------------------
// Best-effort, per-instance controls so tracing stays well under LangSmith's
// free-plan 5,000 base traces/month. The account has no card on file, so
// LangSmith itself hard-stops at the cap; these guards keep the app far below
// it and stop a dead endpoint from adding latency to user requests.
// Serverless instances count independently, so the budget bounds each
// instance, not the fleet; the account-side cap remains the backstop.

const DEFAULT_MAX_RUNS_PER_DAY = 150; // ~4.5k runs/month per instance
const TRACE_FAILURE_THRESHOLD = 3;
const TRACE_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;

let budgetDay = dayKeyUtc();
let runsPostedToday = 0;
let consecutivePostFailures = 0;
let circuitOpenUntil = 0;

function dayKeyUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function maxRunsPerDay(): number {
  const raw = process.env.NWF_LANGSMITH_MAX_RUNS_PER_DAY?.trim();
  if (!raw) return DEFAULT_MAX_RUNS_PER_DAY;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MAX_RUNS_PER_DAY;
}

/** True when the daily run budget is exhausted or the failure circuit is open. */
function traceGuardBlocks(): boolean {
  if (Date.now() < circuitOpenUntil) return true;
  const cap = maxRunsPerDay();
  if (cap === 0) return true;
  const today = dayKeyUtc();
  if (today !== budgetDay) {
    budgetDay = today;
    runsPostedToday = 0;
  }
  return runsPostedToday >= cap;
}

function recordPostSuccess(isRunCreate: boolean): void {
  // Only a successful run creation proves the endpoint is healthy. A run's
  // finalize update can still succeed while creates keep failing (partial
  // outage); letting it reset the counter would keep the circuit from ever
  // tripping, since each failed create is followed by a successful update.
  if (!isRunCreate) return;
  consecutivePostFailures = 0;
  runsPostedToday += 1;
}

function recordPostFailure(): void {
  consecutivePostFailures += 1;
  if (consecutivePostFailures >= TRACE_FAILURE_THRESHOLD) {
    circuitOpenUntil = Date.now() + TRACE_FAILURE_COOLDOWN_MS;
    consecutivePostFailures = 0;
  }
}

type RunPost = (...args: never[]) => Promise<unknown>;

/**
 * Count createRun posts against the daily budget and trip a circuit after
 * repeated post failures. Run creation counts once per run; updates do not.
 */
function guardClientPosts(client: Client): Client {
  const wrap =
    (fn: RunPost, countsTowardBudget: boolean): RunPost =>
    async (...args: never[]) => {
      try {
        const result = await fn(...args);
        recordPostSuccess(countsTowardBudget);
        return result;
      } catch (error) {
        recordPostFailure();
        throw error;
      }
    };
  client.createRun = wrap(
    client.createRun.bind(client) as RunPost,
    true,
  ) as unknown as Client["createRun"];
  client.updateRun = wrap(
    client.updateRun.bind(client) as RunPost,
    false,
  ) as unknown as Client["updateRun"];
  return client;
}

function langSmithClient(): Client | null {
  if (cachedClient !== undefined) return cachedClient;

  const apiKey = process.env.LANGSMITH_API_KEY?.trim();
  const apiUrl = process.env.LANGSMITH_API_URL?.trim();
  if (
    process.env.NWF_LANGSMITH_TRACING !== "true" ||
    !apiKey ||
    !apiUrl
  ) {
    cachedClient = null;
    return null;
  }

  try {
    cachedClient = guardClientPosts(new Client({
      apiKey,
      apiUrl,
      // Payload allowlists below are defense in depth. Never persist prompts,
      // completions, caller IDs, or raw provider errors.
      hideInputs: () => ({}),
      hideOutputs: summarizeAttempt,
      hideMetadata: safeMetadata,
      // The SDK retains the original error unless the anonymizer returns a
      // string-valued error. Returning {} does not redact exceptions.
      anonymizer: () => ({ error: "[redacted]" }),
      omitTracedRuntimeInfo: true,
      blockOnRootRunFinalization: false,
    }));
  } catch {
    cachedClient = null;
  }
  return cachedClient;
}

function safeMetadata(metadata: Record<string, unknown> = {}): Record<string, unknown> {
  const values = metadata ?? {};
  return {
    ...(typeof values.seat === "string" ? { seat: values.seat } : {}),
    ...(typeof values.model === "string" ? { model: values.model } : {}),
    ...(Number.isInteger(values.attempt) ? { attempt: values.attempt } : {}),
    ...(typeof values.primary === "boolean" ? { primary: values.primary } : {}),
    ...(typeof (values.answerOnly ?? values.answer_only) === "boolean"
      ? { answer_only: values.answerOnly ?? values.answer_only } : {}),
  };
}

function summarizeAttempt(value: Record<string, unknown>): Record<string, unknown> {
  const wrapped = value.outputs;
  const result =
    wrapped && typeof wrapped === "object" && !Array.isArray(wrapped)
      ? (wrapped as Record<string, unknown>)
      : value;
  const data = result.data;
  const body = data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : undefined;
  const choiceValue = body?.choices;
  const choice = Array.isArray(choiceValue) && choiceValue[0] && typeof choiceValue[0] === "object"
    ? (choiceValue[0] as Record<string, unknown>)
    : undefined;
  const messageValue = choice?.message;
  const message = messageValue && typeof messageValue === "object"
    ? (messageValue as Record<string, unknown>)
    : undefined;
  const content = typeof message?.content === "string" ? message.content : "";
  const usageValue = body?.usage;
  const usage = usageValue && typeof usageValue === "object"
    ? (usageValue as Record<string, unknown>)
    : undefined;
  const completionDetailsValue = usage?.completion_tokens_details;
  const completionDetails = completionDetailsValue && typeof completionDetailsValue === "object"
    ? (completionDetailsValue as Record<string, unknown>)
    : undefined;
  const reasoningTokens = completionDetails?.reasoning_tokens;
  const finishReason = choice?.finish_reason;
  const safeStatus = result.http_status ?? result.status;
  const safeFinishReason = result.finish_reason ?? finishReason;
  const safeReasoningTokens = result.reasoning_tokens ?? reasoningTokens;
  const safeContentLength = result.content_length ?? content.length;
  const safeHasContent = result.has_content ?? (content.trim().length > 0);

  return {
    ...(typeof safeStatus === "number"
      ? { http_status: safeStatus }
      : {}),
    ...(typeof safeFinishReason === "string" && ["stop", "length", "tool_calls", "content_filter", "function_call", "error"].includes(safeFinishReason)
      ? { finish_reason: safeFinishReason } : {}),
    ...(typeof safeReasoningTokens === "number" && Number.isFinite(safeReasoningTokens)
      ? { reasoning_tokens: safeReasoningTokens }
      : {}),
    ...(typeof safeContentLength === "number" && Number.isFinite(safeContentLength)
      ? { content_length: safeContentLength }
      : {}),
    ...(typeof safeHasContent === "boolean" ? { has_content: safeHasContent } : {}),
  };
}

/**
 * Run one model attempt with opt-in, content-free LangSmith tracing.
 * If tracing is unset or unavailable, the model operation still runs once.
 */
export async function traceCouncilAttempt<T extends AttemptResult>(
  context: CouncilTraceContext,
  operation: () => Promise<T>,
): Promise<T> {
  const client = langSmithClient();
  if (!client) return operation();
  if (traceGuardBlocks()) return operation();

  const state: { complete: boolean; failed: boolean; result?: T; error?: unknown } = {
    complete: false,
    failed: false,
  };
  const traced = traceable(
    async () => {
      try {
        state.result = await operation();
        state.complete = true;
        return state.result;
      } catch (error) {
        state.failed = true;
        state.error = error;
        throw error;
      }
    },
    {
      name: "council.model_attempt",
      run_type: "llm",
      project_name: "nuwrrrld-council-attempts",
      client,
      tracingEnabled: true,
      tags: ["council", "model-attempt"],
      metadata: safeMetadata(context),
      processInputs: () => ({}),
      processOutputs: summarizeAttempt,
    },
  );

  try {
    await traced();
  } catch {
    // LangSmith is an observer. A trace SDK failure before the provider call
    // must not fail the user's Council request or cause a duplicate call.
    if (state.failed) throw state.error;
    if (state.complete) return state.result as T;
    return operation();
  }

  return state.result as T;
}

/** Create a content-free parent run so provider attempts appear as child runs. */
export async function traceCouncilRun<T>(
  seat: string,
  operation: () => Promise<T>,
  runName = "council.run_seat",
): Promise<T> {
  const client = langSmithClient();
  if (!client) return operation();
  if (traceGuardBlocks()) return operation();

  const state: { complete: boolean; failed: boolean; result?: T; error?: unknown } = {
    complete: false,
    failed: false,
  };
  const traced = traceable(
    async () => {
      try {
        state.result = await operation();
        state.complete = true;
        return state.result;
      } catch (error) {
        state.failed = true;
        state.error = error;
        throw error;
      }
    },
    {
      name: runName,
      run_type: "chain",
      project_name: "nuwrrrld-council-attempts",
      client,
      tracingEnabled: true,
      tags: ["council", "seat-run"],
      metadata: { seat },
      processInputs: () => ({}),
      processOutputs: () => ({}),
    },
  );

  try {
    await traced();
  } catch {
    if (state.failed) throw state.error;
    if (state.complete) return state.result as T;
    return operation();
  }

  return state.result as T;
}
