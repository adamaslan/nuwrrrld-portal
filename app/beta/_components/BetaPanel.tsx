"use client";

/**
 * Client island for /beta: request access, accept an invite, or fetch your
 * own invite link. Holds no secrets and does no auth — every decision is in
 * the Server Actions (lib/beta-program-actions.ts), which re-check enabled
 * flags, verified email, caps and revocation on the real call.
 */
import { useState, useTransition } from "react";
import Link from "next/link";
import {
  acceptBetaInvite,
  getMyInviteLink,
  requestBeta,
  type BetaActionResult,
  type BetaProgramState,
} from "@/lib/beta-program-actions";

function ResultLine({ result }: { result: BetaActionResult | null }) {
  if (!result) return null;
  return <p role="status">{result.ok ? result.message : result.error}</p>;
}

function InviteLinkSection() {
  const [pending, startTransition] = useTransition();
  const [link, setLink] = useState<{ url: string; remaining: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div>
      <h2>Invite friends</h2>
      {link ? (
        <p>
          Your invite link (good for {link.remaining} more {link.remaining === 1 ? "friend" : "friends"}):{" "}
          <code style={{ overflowWrap: "anywhere" }}>{link.url}</code>
        </p>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const r = await getMyInviteLink();
              if (r.ok) setLink({ url: r.url, remaining: r.remaining });
              else setError(r.error);
            })
          }
        >
          {pending ? "Getting link…" : "Get my invite link"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function BetaPanel({ state }: { state: BetaProgramState }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<BetaActionResult | null>(null);
  const [joined, setJoined] = useState(false);
  const [requested, setRequested] = useState(false);

  if (state.member || joined) {
    return (
      <div>
        <ResultLine result={joined ? result : null} />
        <p>You&apos;re in the beta.</p>
        <p>
          <Link href="/dashboard" style={{ textDecoration: "underline" }}>
            Go to your dashboard
          </Link>
        </p>
        <InviteLinkSection />
      </div>
    );
  }

  if (state.request === "pending" || requested) {
    return (
      <p>Your request is in. You&apos;ll get access once the admin approves it.</p>
    );
  }

  if (state.request === "rejected") {
    return <p>Your beta request was declined.</p>;
  }

  if (state.request === "approved") {
    return <p>Your request was approved. Refresh or sign in again to see Pro.</p>;
  }

  // No request yet. An invite link in the URL takes priority over the open
  // request form: it skips approval.
  if (state.inviteCode && state.invitesEnabled) {
    return (
      <div>
        <p>A friend invited you. Accept for two months of Pro access.</p>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setResult(null);
              const r = await acceptBetaInvite(state.inviteCode!);
              setResult(r);
              if (r.ok) setJoined(true);
            })
          }
        >
          {pending ? "Joining…" : "Accept invite"}
        </button>
        <ResultLine result={result} />
      </div>
    );
  }

  if (state.requestsEnabled) {
    return (
      <div>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setResult(null);
              const r = await requestBeta();
              setResult(r);
              if (r.ok) setRequested(true);
            })
          }
        >
          {pending ? "Sending…" : "Request beta access"}
        </button>
        <ResultLine result={result} />
      </div>
    );
  }

  return <p>The beta isn&apos;t accepting new members right now.</p>;
}
