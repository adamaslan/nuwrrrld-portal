#!/usr/bin/env node
/**
 * check-portal-health — turn `/api/health` into an alert (P04).
 *
 * `/api/health` returns HTTP 200 for `degraded`, and nothing polled it, so the
 * card-freshness check added in PR #299 made the 2026-10-14 hydration outage
 * visible but never alerted anyone. This script reads the public endpoint
 * (no secret) and exits 1 when a gating dependency is degraded or down, so a
 * scheduled job can hand the failure to scripts/upsert-workflow-failure-issue.sh.
 *
 * Gating dependencies default to `neon,cards`. `mcp` is left out while slot 1
 * (gcp3-backend) is being retired, and `stripe`/`openrouter`/`clerk` report
 * `not_configured` in some environments by design. Any dependency that is
 * `down` (HTTP 503) fails regardless of the gating list.
 *
 * Usage:
 *   node scripts/check-portal-health.mjs
 *   PORTAL_URL=https://... HEALTH_GATING_DEPS=neon,cards,mcp node scripts/check-portal-health.mjs
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_GATING_DEPS = ["neon", "cards"];
const TIMEOUT_MS = 20_000;

/** @param {string | undefined} raw */
export function parseGatingDeps(raw) {
  if (raw === undefined || raw.trim() === "") return DEFAULT_GATING_DEPS;
  const deps = raw.split(",").map((d) => d.trim()).filter(Boolean);
  if (!deps.length || deps.some((d) => !/^[a-z][a-z0-9_]*$/.test(d))) {
    throw new Error(`HEALTH_GATING_DEPS must be a comma-separated list of dependency names (got ${raw})`);
  }
  return deps;
}

/**
 * Decide whether a health response should alert. Pure, for tests.
 * @param {number} httpStatus
 * @param {unknown} body parsed JSON, or null when it did not parse
 * @param {string[]} gatingDeps
 * @returns {{ ok: boolean, problems: string[], summary: string }}
 */
export function healthVerdict(httpStatus, body, gatingDeps = DEFAULT_GATING_DEPS) {
  const problems = [];
  if (!body || typeof body !== "object") {
    return { ok: false, problems: [`HTTP ${httpStatus} with no JSON health body`], summary: "" };
  }
  const deps = Object.entries(body).filter(
    ([, v]) => v && typeof v === "object" && typeof v.status === "string",
  );
  for (const [name, dep] of deps) {
    if (dep.status === "down") problems.push(`${name} is down${dep.error ? ` (${dep.error})` : ""}`);
  }
  for (const name of gatingDeps) {
    const dep = body[name];
    if (!dep || typeof dep !== "object" || typeof dep.status !== "string") {
      problems.push(`${name} is missing from the health response`);
    } else if (dep.status === "degraded") {
      problems.push(`${name} is degraded${dep.error ? ` (${dep.error})` : ""}`);
    }
  }
  if (httpStatus >= 500 && !problems.length) problems.push(`HTTP ${httpStatus}`);
  const summary = deps.map(([name, dep]) => `${name}=${dep.status}`).join(" ");
  return { ok: problems.length === 0, problems: [...new Set(problems)], summary };
}

async function main() {
  const portalUrl = (process.env.PORTAL_URL || "https://financial.nuwrrrld.com").replace(/\/$/, "");
  if (new URL(portalUrl).protocol !== "https:" && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(portalUrl)) {
    throw new Error(`PORTAL_URL must be HTTPS (got ${portalUrl})`);
  }
  const gatingDeps = parseGatingDeps(process.env.HEALTH_GATING_DEPS);

  let res;
  try {
    res = await fetch(`${portalUrl}/api/health`, {
      headers: { "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`::error::portal health unreachable — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* handled by healthVerdict */
  }

  const verdict = healthVerdict(res.status, body, gatingDeps);
  if (!verdict.ok) {
    for (const problem of verdict.problems) console.error(`::error::portal health: ${problem}`);
    console.error(`HTTP ${res.status} ${verdict.summary} (gating: ${gatingDeps.join(",")})`);
    process.exit(1);
  }
  console.log(`portal health ok — HTTP ${res.status} ${verdict.summary} (gating: ${gatingDeps.join(",")})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
