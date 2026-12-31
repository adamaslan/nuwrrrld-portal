/**
 * Plain-words summary for a closed signal card. Pure: every number it quotes
 * comes from the payload it is given, and a sentence is left out when its
 * input is missing. It never says what will happen next.
 */
import type { SignalPayload } from "@/lib/digest";

/** A 1-day move at least this large (percentage points) is worth a sentence. */
export const NOTABLE_MOVE_PCT = 3;

export interface CardSummaryInput {
  signal: SignalPayload;
  /** Yesterday's direction and score for this ticker, when a snapshot exists. */
  previous?: { direction: SignalPayload["direction"]; score?: number } | null;
}

function fmtPct(value: number): string {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}%`;
}

export function cardSummary({ signal, previous }: CardSummaryInput): string[] {
  const sentences: string[] = [];
  const dir = signal.direction;
  const strength = signal.confidence;
  if (dir === "neutral") {
    sentences.push(`No clear direction (${strength} confidence).`);
  } else {
    const label = dir === "bullish" ? "Bullish" : "Bearish";
    if (previous && previous.direction !== dir && previous.direction !== "neutral") {
      sentences.push(`${label} (${strength} confidence), flipped from ${previous.direction} since the last snapshot.`);
    } else {
      sentences.push(`${label} (${strength} confidence).`);
    }
  }

  const move = signal.returns?.["1d"];
  if (!signal.isStale && move?.status === "available" && move.value != null && Math.abs(move.value) >= NOTABLE_MOVE_PCT) {
    sentences.push(`It moved ${fmtPct(move.value)} in the last session.`);
  }

  const counts = signal.signalCounts;
  if (counts && counts.total > 0) {
    sentences.push(`${counts.bullish} of ${counts.total} inputs are bullish and ${counts.bearish} bearish.`);
  }
  return sentences;
}
