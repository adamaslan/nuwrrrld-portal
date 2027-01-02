/**
 * POST /api/pipeline/signals-ai — card-pack text for /dashboard/signals (A01–A07).
 *
 * Reads the stored signal_facts for the session. Dry run by default: it reports how many model calls
 * a live run would make and writes nothing; no model is called. A live run needs signals_ai live,
 * the OpenRouter key, and dryRun:false. Each ticker is stored as signal_card_ai, subject = ticker.
 * Auth: Bearer PORTAL_PUSH_SECRET.
 */
import { NextRequest, NextResponse } from "next/server";
import { flagLive } from "@/lib/flags";
import { requirePushSecret } from "@/lib/pipeline-auth";
import { getPrecomputed, savePrecomputed } from "@/lib/precomputed-ai-db";
import { isIsoDate } from "@/lib/shared/engine-bars";
import { callCardPackModel } from "@/lib/signals-ai-call";
import { cardsFromFactsPayload, runCardPack, type CardAi } from "@/lib/shared/signals-ai-batch";

export const maxDuration = 300;

interface FactsPayload {
  asOf: string;
  order?: string[];
  tickers?: Record<string, Record<string, unknown>>;
}

export async function POST(req: NextRequest) {
  const denied = requirePushSecret(req, "signals-ai");
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { session?: unknown; dryRun?: unknown };
  if (!isIsoDate(body.session)) {
    return NextResponse.json({ error: "session must be YYYY-MM-DD" }, { status: 400 });
  }
  const dryRun = body.dryRun !== false;

  const facts = await getPrecomputed<FactsPayload>("signal_facts", "latest");
  if (!facts) return NextResponse.json({ error: "no facts stored" }, { status: 404 });
  if (facts.payload.asOf !== body.session) {
    return NextResponse.json({ error: "stored facts are for a different session", asOf: facts.payload.asOf }, { status: 409 });
  }

  const cards = cardsFromFactsPayload(facts.payload);
  const previous: Record<string, { inputHash: string; promptVersion: string }> = {};
  for (const c of cards) {
    const prior = await getPrecomputed<CardAi>("signal_card_ai", c.ticker);
    if (prior) previous[c.ticker] = { inputHash: prior.payload.inputHash, promptVersion: prior.payload.promptVersion };
  }

  if (dryRun) {
    // No model call: the pack runs with a model that always fails, so every field is a template.
    const plan = await runCardPack(cards, body.session, previous, async () => {
      throw new Error("dry run");
    });
    return NextResponse.json({
      ok: true, dryRun: true, written: false,
      summary: { tickers: cards.length, skipped: plan.skipped.length, modelCalls: plan.calls },
    });
  }

  if (!flagLive("signals_ai")) {
    return NextResponse.json({ error: "signals_ai is not live" }, { status: 409 });
  }
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI not configured" }, { status: 503 });

  const result = await runCardPack(cards, body.session, previous, (prompt) => callCardPackModel(apiKey, prompt));
  let written = 0;
  for (const [ticker, card] of Object.entries(result.results)) {
    if (await savePrecomputed("signal_card_ai", ticker, card, null)) written += 1;
  }
  return NextResponse.json({
    ok: true, dryRun: false, written: written > 0,
    summary: { tickers: cards.length, skipped: result.skipped.length, written, modelCalls: result.calls, modelUsed: result.modelUsed },
  });
}
