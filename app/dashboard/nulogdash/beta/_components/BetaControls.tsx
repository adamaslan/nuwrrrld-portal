"use client";

/**
 * Client island for the Beta testers panel: a grant form and per-row renewal and revoke.
 * Holds no secrets and does no auth — every decision is in the Server Actions
 * (lib/nulogdash-beta-actions.ts).
 */
import { useState, useTransition } from "react";
import { grantBeta, renewBeta, revokeBeta, revokePendingBeta, type BetaActionResult } from "@/lib/nulogdash-beta-actions";

import type { BetaGrantRow } from "@/lib/beta-grant-list";

function ResultLine({ result }: { result: BetaActionResult | null }) {
  if (!result) return null;
  return (
    <p role="status" className={result.ok ? "nld-result nld-result--ok" : "nld-result nld-result--err"}>
      {result.ok ? result.message : result.error}
      {result.ok && result.signupUrl && <><br /><a href={result.signupUrl} style={{ textDecoration: "underline", overflowWrap: "anywhere" }}>Signup link (no access token)</a><br />This link only opens signup. Beta requires a verified primary email added by an admin.</>}
    </p>
  );
}

export function GrantForm({ canMutate }: { canMutate: boolean }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<BetaActionResult | null>(null);
  const [email, setEmail] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [note, setNote] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);
    startTransition(async () => {
      try {
        const r = await grantBeta({ email, expiresAt, note });
        setResult(r);
        if (r.ok) {
          setEmail("");
          setExpiresAt("");
          setNote("");
        }
      } catch (err) {
        setResult({ ok: false, error: err instanceof Error ? err.message : "Grant failed." });
      }
    });
  }

  return (
    <form className="nld-beta-form" onSubmit={submit}>
      <label>
        Email
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
      </label>
      <details>
      <summary>Optional expiry and note</summary>
      <label>
        Expires (optional)
        <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
      </label>
      <label>
        Note (optional)
        <input type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      </details>
      <button type="submit" className="nld-trigger-btn" disabled={pending || !canMutate}>
        {pending ? "Adding…" : "Add to beta"}
      </button>
      <ResultLine result={result} />
    </form>
  );
}

type RowAction = "renew" | "revoke";

function TesterActions({ row, canMutate }: { row: BetaGrantRow; canMutate: boolean }) {
  const [action, setAction] = useState<RowAction | null>(null);
  const [expiresAt, setExpiresAt] = useState("");
  const [result, setResult] = useState<BetaActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const { userId, email, renewalEmail, expiresAt: expectedExpiry } = row;

  function choose(next: RowAction | null) {
    setResult(null);
    setExpiresAt("");
    setAction(next);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !canMutate || !action) return;
    if (action === "renew" && (!renewalEmail || !expectedExpiry)) return;
    setResult(null);
    startTransition(async () => {
      try {
        const r = action === "renew" && renewalEmail && expectedExpiry
          ? await renewBeta({ userId, expectedEmail: renewalEmail, expectedExpiry, expiresAt })
          : await revokeBeta({ userId });
        setResult(r);
        if (r.ok) setAction(null);
      } catch {
        setResult({ ok: false, error: "Could not confirm the change. Refresh the page before trying again." });
      }
    });
  }

  return (
    <div className="nld-beta-actions">
      {!action ? (
        <div className="nld-beta-buttons">
          {renewalEmail && expectedExpiry && (
            <button type="button" className="nld-trigger-btn" disabled={!canMutate}
              aria-label={`Renew ${email}`} onClick={() => choose("renew")}>Renew</button>
          )}
          <button type="button" className="nld-trigger-btn" disabled={!canMutate}
            aria-label={`Revoke ${email}`} onClick={() => choose("revoke")}>Revoke</button>
        </div>
      ) : (
        <form className="nld-beta-row-form" onSubmit={submit} aria-label={`${action === "renew" ? "Renew" : "Revoke"} beta grant for ${email}`}>
          {action === "renew" ? (
            <label>
              New expiry (UTC)
              <input type="date" required value={expiresAt} disabled={pending || !canMutate}
                onChange={(e) => { setExpiresAt(e.target.value); setResult(null); }} />
            </label>
          ) : <span>Remove this beta grant?</span>}
          <div className="nld-beta-buttons">
            <button type="submit" className="nld-trigger-btn" disabled={pending || !canMutate}>
              {action === "renew" ? (pending ? "Saving…" : "Save renewal") : (pending ? "Revoking…" : "Confirm revoke")}
            </button>
            <button type="button" className="nld-trigger-btn" disabled={pending} onClick={() => choose(null)}>Cancel</button>
          </div>
        </form>
      )}
      <ResultLine result={result} />
    </div>
  );
}

export function TesterTable({ grants, canMutate }: { grants: BetaGrantRow[]; canMutate: boolean }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const query = search.trim().toLowerCase();
  const visible = grants.filter((row) =>
    row.email.toLowerCase().includes(query) && (status === "all" || row.active === (status === "active")),
  );
  const active = grants.filter((row) => row.active).length;

  if (!grants.length) return <p className="nld-empty">No grants in this list.</p>;
  return (
    <>
      <div className="nld-beta-form nld-beta-filter">
        <label>
          Find a tester
          <input type="search" placeholder="Search by email" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All ({grants.length})</option>
            <option value="active">Active ({active})</option>
            <option value="expired">Expired ({grants.length - active})</option>
          </select>
        </label>
        {(search || status !== "all") && (
          <button type="button" className="nld-trigger-btn" onClick={() => { setSearch(""); setStatus("all"); }}>Clear filters</button>
        )}
      </div>
      <p className="nld-meta nld-beta-count" role="status">Showing {visible.length} of {grants.length} listed grants</p>
      {visible.length === 0 ? <p className="nld-empty">No testers match these filters.</p> : (
        <div className="nld-table-wrap" role="region" aria-label="Beta testers table" tabIndex={0}>
          <table className="nld-table nld-beta-table" role="table">
            <thead role="rowgroup">
              <tr role="row"><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Granted</th><th scope="col">Expires (UTC)</th><th scope="col">Note</th><th scope="col">Actions</th></tr>
            </thead>
            <tbody role="rowgroup">
              {visible.map((row) => (
                <tr role="row" key={row.userId} className={row.active ? undefined : "nld-row--not_run"}>
                  <td role="cell">{row.email}</td>
                  <td role="cell"><span className={`nld-badge nld-badge--${row.active ? "pass" : "not_run"}`}>{row.active ? "Active" : "Expired"}</span></td>
                  <td role="cell"><span className="nld-beta-mobile-label" aria-hidden="true">Granted </span>{row.grantedAt ?? "—"}</td>
                  <td role="cell"><span className="nld-beta-mobile-label" aria-hidden="true">Expires (UTC) </span>{row.expiresAt ?? "Never"}</td>
                  <td role="cell"><span className="nld-beta-mobile-label" aria-hidden="true">Note </span>{row.note ?? "—"}</td>
                  <td role="cell"><TesterActions row={row} canMutate={canMutate} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function RevokePendingButton({ emailId, canMutate }: { emailId: string; canMutate: boolean }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<BetaActionResult | null>(null);
  return <>
    <button type="button" className="nld-trigger-btn" disabled={pending || !canMutate}
      onClick={() => startTransition(async () => {
        try { setResult(await revokePendingBeta({ emailId })); }
        catch { setResult({ ok: false, error: "Could not revoke email grant. Try again." }); }
      })}>{pending ? "Revoking…" : "Revoke email grant"}</button>
    <ResultLine result={result} />
  </>;
}
