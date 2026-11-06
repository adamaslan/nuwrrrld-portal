/**
 * Server-side loader for the reconstructed historical-replay research artifact.
 *
 * The artifact is one aggregate JSON file, `data/replay/historical-replay.json`:
 *   { "expected": { "tickers": string[], "seedHash": string, "engineHash": string },
 *     "manifest": <the offline runner's manifest.json> }
 * It carries ledger rows and pooled buckets only (no prices, no per-ticker detail).
 * No database, no network. A missing file is "not computed", never an error, and
 * validation is entirely delegated to readHistoricalReplay.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { readHistoricalReplay, type ReplayReadResult } from "@/lib/shared/historical-replay-view";

export const REPLAY_ARTIFACT = path.join(process.cwd(), "data", "replay", "historical-replay.json");

const invalid = (reason: string): ReplayReadResult => ({ status: "invalid_run", view: null, reason });
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function loadHistoricalReplay(
  file: string = REPLAY_ARTIFACT,
  now: () => Date = () => new Date(),
): Promise<ReplayReadResult> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { status: "not_computed", view: null };
    return invalid("artifact unreadable");
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return invalid("artifact is not valid JSON");
  }
  if (!record(envelope) || !record(envelope.expected) || !("manifest" in envelope)) return invalid("artifact envelope malformed");
  const { tickers, seedHash, engineHash } = envelope.expected;
  if (!Array.isArray(tickers) || !tickers.every((t) => typeof t === "string")
    || typeof seedHash !== "string" || typeof engineHash !== "string") return invalid("artifact expected-provenance malformed");
  return readHistoricalReplay(envelope.manifest, { tickers, seedHash, engineHash, today: now().toISOString().slice(0, 10) });
}
