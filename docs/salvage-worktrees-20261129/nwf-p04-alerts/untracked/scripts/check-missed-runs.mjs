#!/usr/bin/env node
/**
 * check-missed-runs — alert when a scheduled workflow did not run (P04).
 *
 * Every other alert in this repo fires from *inside* a run. A cron GitHub
 * dropped, a workflow that was disabled (manually or for 60 days of repo
 * inactivity), or a schedule nobody noticed was removed produces no run and
 * therefore no alert. This script reads the checked-in `schedule:` crons
 * (with their optional `timezone:`), works out the most recent slot that
 * should already have fired, and checks the Actions API for a `schedule` run
 * created at or after that slot. Any gap, or any non-active workflow, exits 1.
 *
 * GitHub delays scheduled runs, sometimes by hours (P04 observed ~5 h on
 * 2026-10-20), so a slot only counts as missed once MISSED_RUN_GRACE_HOURS
 * (default 6) have passed. Each workflow is judged on its latest slot that is
 * already past the grace window, however far back that is: daily, weekly and
 * monthly schedules alike. A fixed lookback window would silently skip any
 * weekly or monthly job whose latest slot fell outside it. The search stops
 * at the first match, capped at MAX_SEARCH_DAYS for a cron that never fires.
 *
 * Needs GH_TOKEN with actions:read and GITHUB_REPOSITORY. Read-only.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FIELD_RANGES = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7], // day of week (0 and 7 are Sunday)
];

/** Expand one cron field to a Set of allowed values. Numbers, *, a-b, lists, /step. */
export function parseCronField(field, [min, max]) {
  const values = new Set();
  for (const part of field.split(",")) {
    const match = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!match) throw new Error(`unsupported cron field "${field}"`);
    const [, range, stepRaw] = match;
    const step = stepRaw ? Number(stepRaw) : 1;
    let [lo, hi] = range === "*" ? [min, max] : range.split("-").map(Number);
    if (hi === undefined) hi = stepRaw ? max : lo;
    if (step < 1 || lo < min || hi > max || lo > hi) throw new Error(`cron field "${field}" out of range`);
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return values;
}

/** @returns {{ minute:Set<number>, hour:Set<number>, dom:Set<number>, month:Set<number>, dow:Set<number>, domRestricted:boolean, dowRestricted:boolean }} */
export function parseCron(expression) {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error(`cron "${expression}" must have five fields`);
  const [minute, hour, dom, month, dowRaw] = fields.map((f, i) => parseCronField(f, FIELD_RANGES[i]));
  const dow = new Set([...dowRaw].map((d) => d % 7));
  return { minute, hour, dom, month, dow, domRestricted: fields[2] !== "*", dowRestricted: fields[4] !== "*" };
}

/** A cron that never matches (e.g. Feb 30) stops the backward search here. */
export const MAX_SEARCH_DAYS = 400;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

const formatters = new Map();
function formatter(timeZone) {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

/** Minutes `timeZone` is ahead of UTC at `ms` (whole-minute instant). */
function offsetMinutes(ms, timeZone) {
  if (timeZone === "UTC") return 0;
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((asUtc - ms) / MINUTE_MS);
}

/** Wall-clock fields for `ms` given the zone's offset at that instant. */
function wallFields(ms, offset) {
  const w = new Date(ms + offset * MINUTE_MS);
  return { minute: w.getUTCMinutes(), hour: w.getUTCHours(), dom: w.getUTCDate(), month: w.getUTCMonth() + 1, dow: w.getUTCDay() };
}

function fieldsMatch(cron, t) {
  if (!cron.minute.has(t.minute) || !cron.hour.has(t.hour) || !cron.month.has(t.month)) return false;
  // Standard cron: when both day fields are restricted, either may match.
  const domOk = cron.dom.has(t.dom);
  const dowOk = cron.dow.has(t.dow);
  if (cron.domRestricted && cron.dowRestricted) return domOk || dowOk;
  return domOk && dowOk;
}

export function cronMatches(cron, date, timeZone = "UTC") {
  const ms = Math.floor(date.getTime() / MINUTE_MS) * MINUTE_MS;
  return fieldsMatch(cron, wallFields(ms, offsetMinutes(ms, timeZone)));
}

/**
 * Most recent minute at or before `to` matching any schedule, searching back
 * at most MAX_SEARCH_DAYS. Returns null only for schedules that never fire.
 * The zone offset is looked up once per UTC hour (and per minute only in an
 * hour where it changes), so a monthly cron costs ~750 lookups, not ~45,000.
 */
export function latestSlot(schedules, to) {
  const parsed = schedules.map((s) => ({ cron: parseCron(s.cron), timeZone: s.timezone || "UTC" }));
  const end = Math.floor(to.getTime() / MINUTE_MS) * MINUTE_MS;
  const stop = end - MAX_SEARCH_DAYS * 24 * HOUR_MS;
  let best = null;
  for (const { cron, timeZone } of parsed) {
    let hourEnd = end;
    while (hourEnd >= stop && (best === null || hourEnd > best)) {
      const hourStart = Math.max(Math.floor(hourEnd / HOUR_MS) * HOUR_MS, stop);
      const offEnd = offsetMinutes(hourEnd, timeZone);
      const stable = offsetMinutes(hourStart, timeZone) === offEnd;
      let found = null;
      for (let t = hourEnd; t >= hourStart; t -= MINUTE_MS) {
        if (best !== null && t <= best) break;
        const offset = stable ? offEnd : offsetMinutes(t, timeZone);
        if (fieldsMatch(cron, wallFields(t, offset))) { found = t; break; }
      }
      if (found !== null) { best = found; break; }
      hourEnd = hourStart - MINUTE_MS;
    }
  }
  return best === null ? null : new Date(best);
}

/** Extract `- cron:` entries (and an optional following `timezone:`) from workflow YAML text. */
export function extractSchedules(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const schedules = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*-\s*cron:\s*['"]([^'"]+)['"]/);
    if (!m) continue;
    const tz = lines[i + 1]?.match(/^\s*timezone:\s*['"]?([A-Za-z_]+(?:\/[A-Za-z_]+)*)['"]?\s*(?:#.*)?$/);
    schedules.push({ cron: m[1], timezone: tz ? tz[1] : "UTC" });
  }
  return schedules;
}

/**
 * Decide which workflows missed their latest slot. Pure, for tests.
 * @param {{ path: string, state: string, schedules: {cron:string,timezone:string}[], scheduleRunTimes: string[] }[]} workflows
 * @param {Date} now
 * @param {{ graceHours: number }} windows
 */
export function findMissedRuns(workflows, now, { graceHours }) {
  const problems = [];
  const to = new Date(now.getTime() - graceHours * HOUR_MS);
  for (const wf of workflows) {
    if (!wf.schedules.length) continue;
    if (wf.state !== "active") {
      problems.push(`${wf.path} has a schedule but is ${wf.state}`);
      continue;
    }
    const slot = latestSlot(wf.schedules, to);
    if (!slot) {
      problems.push(`${wf.path} has a schedule that never fires within ${MAX_SEARCH_DAYS} days`);
      continue;
    }
    const ran = wf.scheduleRunTimes.some((t) => Date.parse(t) >= slot.getTime());
    if (!ran) problems.push(`${wf.path} has no scheduled run since the ${slot.toISOString()} slot`);
  }
  return problems;
}

function parseHours(raw, fallback, name) {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
  return n;
}

async function gh(path) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`GitHub API ${path} returned HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!process.env.GH_TOKEN || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error("check-missed-runs: GH_TOKEN and GITHUB_REPOSITORY (owner/name) are required");
    process.exit(2);
  }
  const graceHours = parseHours(process.env.MISSED_RUN_GRACE_HOURS, 6, "MISSED_RUN_GRACE_HOURS");

  const dir = ".github/workflows";
  const local = new Map(
    readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .map((f) => [`${dir}/${f}`, extractSchedules(readFileSync(join(dir, f), "utf8"))]),
  );
  const { workflows: remote } = await gh(`repos/${repo}/actions/workflows?per_page=100`);
  const inputs = [];
  for (const wf of remote) {
    const schedules = local.get(wf.path) ?? [];
    if (!schedules.length) continue;
    const runs = await gh(`repos/${repo}/actions/workflows/${wf.id}/runs?event=schedule&per_page=10`);
    inputs.push({ path: wf.path, state: wf.state, schedules, scheduleRunTimes: runs.workflow_runs.map((r) => r.created_at) });
  }
  for (const path of local.keys()) {
    if (local.get(path).length && !remote.some((wf) => wf.path === path)) {
      inputs.push({ path, state: "not registered with GitHub Actions", schedules: local.get(path), scheduleRunTimes: [] });
    }
  }

  const problems = findMissedRuns(inputs, new Date(), { graceHours });
  console.log(`checked ${inputs.length} scheduled workflow(s); grace ${graceHours}h`);
  if (problems.length) {
    for (const p of problems) console.error(`::error::missed run: ${p}`);
    process.exit(1);
  }
  console.log("every scheduled workflow ran for its latest due slot");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
