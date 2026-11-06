/**
 * Server-side loader for the reconstructed historical-replay research artifact.
 *
 * Trust model (hardened after independent review):
 * - Provenance anchors (seed + engine hashes) come from SERVER env config
 *   (REPLAY_SEED_SHA256 / REPLAY_ENGINE_SHA256), never from the artifact: an
 *   artifact that pins its own anchors can attest anything. Unset anchors fail
 *   closed with invalid_run, not a guess.
 * - The artifact supplies only the expected ticker list and the manifest; the
 *   shared reader cross-checks every ledger row against that list. Binding the
 *   ticker list itself to the pinned seed hash needs the seed file server-side
 *   (future hardening).
 * - One aggregate JSON file: { "expected": { "tickers": string[] }, "manifest": ... }.
 *   Ledger rows and pooled buckets only - no prices, no per-ticker detail.
 * - Path: REPLAY_ARTIFACT_PATH, default data/replay/historical-replay.json under
 *   the app root. Never committed (see .gitignore). On serverless deploys
 *   process.cwd() and a readable artifact path are not guaranteed; set
 *   REPLAY_ARTIFACT_PATH to a mounted location before flipping the flag.
 * - Opened O_NOFOLLOW and fstat'd: symlinks, non-regular files and oversize
 *   artifacts are rejected. A missing file is "not_computed", never an error.
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { readHistoricalReplay, type ReplayReadResult } from "@/lib/shared/historical-replay-view";

export const REPLAY_ARTIFACT_DEFAULT = path.join("data", "replay", "historical-replay.json");

/** Aggregate JSON only; the real 954-row artifact is about 230 KB. */
const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;

const invalid = (reason: string): ReplayReadResult => ({ status: "invalid_run", view: null, reason });
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export async function loadHistoricalReplay(
  file: string = process.env.REPLAY_ARTIFACT_PATH ?? path.join(process.cwd(), REPLAY_ARTIFACT_DEFAULT),
  now: () => Date = () => new Date(),
  anchors: { seedHash?: string; engineHash?: string } = {
    seedHash: process.env.REPLAY_SEED_SHA256,
    engineHash: process.env.REPLAY_ENGINE_SHA256,
  },
): Promise<ReplayReadResult> {
  if (!anchors.seedHash || !anchors.engineHash) return invalid("server provenance anchors not configured");
  let raw: string;
  try {
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stats = await handle.stat();
      if (!stats.isFile()) return invalid("artifact is not a regular file");
      if (stats.size > MAX_ARTIFACT_BYTES) return invalid("artifact too large");
      raw = await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { status: "not_computed", view: null };
    if (code === "ELOOP") return invalid("artifact must not be a symlink");
    return invalid("artifact unreadable");
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return invalid("artifact is not valid JSON");
  }
  if (!record(envelope) || !record(envelope.expected) || !("manifest" in envelope)) return invalid("artifact envelope malformed");
  const { tickers } = envelope.expected;
  if (!Array.isArray(tickers) || !tickers.length || !tickers.every((t) => typeof t === "string" && t.trim().length > 0))
    return invalid("artifact expected tickers malformed");
  return readHistoricalReplay(envelope.manifest, {
    tickers,
    seedHash: anchors.seedHash,
    engineHash: anchors.engineHash,
    today: now().toISOString().slice(0, 10),
  });
}
