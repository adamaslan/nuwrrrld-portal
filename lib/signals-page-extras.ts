import "server-only";
import { flagLive } from "@/lib/flags";
import { getPrecomputed } from "@/lib/precomputed-ai-db";
import type { FastScansPayload, SignalExtras } from "@/lib/shared/signals-page-extras";

/**
 * Read the nightly extras for /dashboard/signals. A flag that is not live reads nothing.
 * Any failed read returns null for that extra, so the page renders as it did before.
 */
export async function loadSignalExtras(): Promise<SignalExtras> {
  const scans = flagLive("signals_fast_scans")
    ? (await getPrecomputed<FastScansPayload>("fast_scans", "latest"))?.payload ?? null
    : null;
  return { scans };
}
