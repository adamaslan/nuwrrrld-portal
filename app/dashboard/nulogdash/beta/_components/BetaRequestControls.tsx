"use client";

/**
 * Approve / decline buttons for /beta requests in the Beta testers panel.
 * Holds no secrets and does no auth — every decision is in the Server
 * Actions (lib/beta-program-actions.ts), behind canPerformAdminAction.
 */
import { useState, useTransition } from "react";
import { approveBetaRequest, rejectBetaRequest, type BetaActionResult } from "@/lib/beta-program-actions";

export function RequestDecisionButtons({ userId, canMutate }: { userId: string; canMutate: boolean }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<BetaActionResult | null>(null);
  const [done, setDone] = useState(false);

  function decide(action: (raw: { userId: string }) => Promise<BetaActionResult>) {
    startTransition(async () => {
      try {
        const r = await action({ userId });
        setResult(r);
        if (r.ok) setDone(true);
      } catch (err) {
        setResult({ ok: false, error: err instanceof Error ? err.message : "Action failed." });
      }
    });
  }

  if (done) return <p role="status">{result?.ok ? result.message : null}</p>;

  return (
    <span>
      <button type="button" className="nld-trigger-btn" disabled={pending || !canMutate} onClick={() => decide(approveBetaRequest)}>
        Approve
      </button>{" "}
      <button type="button" disabled={pending || !canMutate} onClick={() => decide(rejectBetaRequest)}>
        Decline
      </button>
      {result && !result.ok && <p role="alert">{result.error}</p>}
    </span>
  );
}
