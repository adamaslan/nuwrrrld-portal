#!/usr/bin/env node
/**
 * Production hydration as one Cloud Run job: the same scripts the GitHub crons
 * run (hydrate-universe.yml, then engine-nightly.yml), then a copy of the
 * result to CockroachDB as the last step of every scheduled run.
 *
 * Slots are decided from the exchange calendar before anything is fetched
 * (see slotFor). A closed day or a run before the open stops there.
 * Scheduled at 9:50, 12:20 and 16:20 New York.
 *
 * - readiness (open to open + SIP delay): no feed prices exist yet, so nothing is
 *   fetched. Readiness is a skip, not a successful data run.
 * - intraday (the session, until close + SIP delay; 9:50 and 12:20):
 *   hydrate-local --intraday, then the copy. Partial bars are stored with
 *   is_final=false and are backed up too, because the backup mirrors Neon.
 *   The engine is skipped.
 * - after-session (16:20): the full chain (cards, bars, engine), then the copy.
 *   A step runs only if the one before it succeeded.
 *
 * Dry run unless ENABLE_HYDRATION_WRITES=true: bars are fetched and computed,
 * nothing is posted, the engine is skipped, and the copy only reads.
 */
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SIP_DELAY_MINUTES } from "../../lib/shared/hydration-constants.mjs";
import { parseDoneLine } from "../../scripts/engine-gate.mjs";
import { newYorkDate } from "../../scripts/lib/hydrate-indicators.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
// Same cap as hydrate-universe.yml: far more than the known dead symbols.
const MAX_UNSERVABLE = 50;
const MIN_SESSION_COVERAGE = 0.95;
// The hydrate and engine scripts talk to the portal, never to a database.
const DATABASE_ENV = ["SOURCE_DATABASE_URL", "COCKROACH_DATABASE_URL"];

const minutesOf = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/** Today's exchange session ({ open: "09:30", close: "16:00" }), or null on a closed day. */
async function exchangeSession(env, now) {
  const today = newYorkDate(now);
  const response = await fetch(`https://paper-api.alpaca.markets/v2/calendar?start=${today}&end=${today}`, {
    headers: { "APCA-API-KEY-ID": env.ALPACA_API_KEY, "APCA-API-SECRET-KEY": env.ALPACA_API_SECRET },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Alpaca calendar returned ${response.status}`);
  return (await response.json()).find((day) => day.date === today) ?? null;
}

/**
 * True while today's daily bar is still forming, early closes included. That
 * runs past the bell by the SIP delay: until then the bar lacks its last
 * minutes. A run in that gap changes nothing, because hydrate-local --intraday
 * checks the exchange clock itself and skips.
 */
export function newestBarIsPartial(session, now = new Date()) {
  if (!session) return false;
  const minutes = nyMinutes(now);
  return minutes >= minutesOf(session.open) && minutes < minutesOf(session.close) + SIP_DELAY_MINUTES;
}

/** Minutes past midnight in New York at `now`. */
function nyMinutes(now) {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
  return minutesOf(time);
}

/**
 * Where a run falls, decided before anything is fetched:
 * "closed" (holiday or weekend), "before-open", "readiness" (open until the SIP
 * delay has passed: no post-open prices yet), "intraday" (partial bar, to the
 * close plus the SIP delay), or "after-session".
 */
export function slotFor(session, now = new Date()) {
  if (!session) return "closed";
  const minutes = nyMinutes(now);
  if (minutes < minutesOf(session.open)) return "before-open";
  if (minutes < minutesOf(session.open) + SIP_DELAY_MINUTES) return "readiness";
  if (minutes < minutesOf(session.close) + SIP_DELAY_MINUTES) return "intraday";
  return "after-session";
}

const SKIP_REASON = {
  closed: "exchange closed today (holiday or weekend)",
  readiness: "the feed is still delayed past the open",
  "before-open": "before the session opens",
};

/** The pass/fail rules of hydrate-universe.yml's Summarize step. Null when the run is good. */
export function hydrationProblem(logText) {
  const done = parseDoneLine(logText);
  if (!done) return "hydration printed no single [done] line";
  const n = (key) => Number(done[key] ?? 0);
  if (done.status === "skipped") return "hydration skipped";
  if (done.status === "fail") return "hydration status is fail";
  if (n("total") > 0 && n("written") === 0
      && !(n("skipped") > 0 && n("post-failures") === 0 && n("calc-errors") === 0)) {
    return `attempted ${done.total} symbols but wrote no cards`;
  }
  if (n("unservable") > MAX_UNSERVABLE) return `${done.unservable} unservable symbols (cap ${MAX_UNSERVABLE})`;
  return null;
}

/** Run one repo script, echoing its stdout and returning it. Rejects on a non-zero exit. */
function runScript(script, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text) => { output += text; process.stdout.write(text); });
    child.on("error", reject);
    child.on("close", (code, signal) => code === 0
      ? resolve(output)
      : reject(new Error(`${script} exited with ${signal ?? code}`)));
  });
}

async function latestPortalBarDate(env) {
  const url = new URL("/api/pipeline/hydrate-universe?meta=freshness", env.PORTAL_URL);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${env.PORTAL_PUSH_SECRET}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`portal freshness returned ${response.status}`);
  const { latestBarDate } = await response.json();
  if (!latestBarDate) throw new Error("portal reports no card bar date");
  return String(latestBarDate).slice(0, 10);
}

async function sessionCoverage(env, barDate, requireFinal) {
  const url = new URL("/api/pipeline/hydrate-universe", env.PORTAL_URL);
  url.search = new URLSearchParams({ meta: "session-coverage", barDate, final: String(requireFinal) });
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${env.PORTAL_PUSH_SECRET}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`portal session coverage returned ${response.status}`);
  return response.json();
}

async function copy(options) {
  const { copyToCockroach } = await import("./cockroach-copy.mjs");
  return copyToCockroach(options);
}

export async function runHydration({
  env = process.env, args = [], now = new Date(),
  run = runScript, sessionFor = exchangeSession, latestBarDate = latestPortalBarDate,
  coverageForSession = sessionCoverage, copyStep = copy,
} = {}) {
  // Checked first so a half-configured job stops before it writes anything.
  for (const name of ["PORTAL_URL", "PORTAL_PUSH_SECRET", "ALPACA_API_KEY", "ALPACA_API_SECRET", ...DATABASE_ENV]) {
    if (!env[name]?.trim()) throw new Error(`${name} is not set`);
  }
  const dryRun = env.ENABLE_HYDRATION_WRITES !== "true";
  const dryFlag = dryRun ? ["--dry-run"] : [];
  const marketDate = newYorkDate(now);
  const slot = slotFor(await sessionFor(env, now), now);
  console.log(`[job] slot=${slot} market-date=${marketDate} dry-run=${dryRun}`);
  if (SKIP_REASON[slot]) {
    console.log(`[job] skip: ${SKIP_REASON[slot]}`);
    return { slot, ran: false };
  }

  async function proveCards(log, requireFinal) {
    const receipt = parseDoneLine(log);
    if (receipt?.status === "skipped") return false;
    const problem = hydrationProblem(log);
    if (problem) throw new Error(problem);
    if (dryRun) {
      const total = Number(receipt.total);
      const usable = Number(receipt["session-symbols"]);
      if (receipt.status !== "dry-run" || receipt["session-date"] !== marketDate ||
          !Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(usable) ||
          usable > total || usable / total < MIN_SESSION_COVERAGE) {
        throw new Error(`dry-run coverage is insufficient for session ${marketDate}`);
      }
    } else {
      if (!["ok", "degraded", "partial"].includes(receipt.status)) {
        throw new Error(`hydration coverage status ${receipt.status} is not usable for ${marketDate}`);
      }
      const latest = await latestBarDate(env);
      if (latest !== marketDate) throw new Error(`stale or unexpected portal bar date: expected ${marketDate}`);
      const result = await coverageForSession(env, marketDate, requireFinal);
      if (result.barDate !== marketDate || result.final !== requireFinal ||
          !Number.isSafeInteger(result.active) || result.active <= 0 || !Number.isSafeInteger(result.covered) ||
          result.covered > result.active || result.covered / result.active < MIN_SESSION_COVERAGE) {
        throw new Error(`insufficient portal session coverage for ${marketDate}`);
      }
    }
    return true;
  }

  const copyToBackup = async () => copyStep({
    sourceUrl: env.SOURCE_DATABASE_URL,
    targetUrl: env.COCKROACH_DATABASE_URL,
    // No current-day rows can be required from a writer-disabled run.
    expectedBarDate: dryRun ? await latestBarDate(env) : marketDate,
    full: args.includes("--full-copy"),
    dryRun,
  });

  const scriptEnv = { ...env, HOST: "gcp" };
  for (const name of DATABASE_ENV) delete scriptEnv[name];

  const intraday = slot === "intraday";
  const log = await run("scripts/hydrate-local.mjs", [...(intraday ? ["--intraday"] : []), ...dryFlag], scriptEnv);
  if (!(await proveCards(log, !intraday))) {
    console.log(`[job] skip: hydration worker skipped ${marketDate}; no engine or copy`);
    return { slot, ran: false };
  }
  if (!intraday) {
    await run("scripts/engine-bars.mjs", dryFlag, scriptEnv);
    if (!dryRun) await run("scripts/engine-run.mjs", ["--mode=shadow"], scriptEnv);
  }
  await copyToBackup();
  if (dryRun) {
    console.log("[job] dry run complete: no Portal or backup writes");
  } else {
    console.log(intraday ? "[job] intraday session verified and copied; engine skipped" : "[job] settled session verified and copied");
  }
  return { slot, ran: true, mode: intraday ? "intraday" : "settled" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runHydration({ args: process.argv.slice(2) }).catch((error) => {
    console.error(`hydration job failed: ${error.message}`);
    process.exitCode = 1;
  });
}
