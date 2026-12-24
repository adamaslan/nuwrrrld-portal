import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { hydrationProblem, newestBarIsPartial, runHydration, slotFor } from "@/deploy/hydration-job/run.mjs";
import {
  TABLES,
  assertEndpoints,
  assertSourceIsCurrent,
  assertSourceIsNewest,
  assertRestorable,
  copyBetween,
  selectSql,
  upsertSql,
  readbackSql,
  writeVerifiedBatch,
} from "@/deploy/hydration-job/cockroach-copy.mjs";

const DRY = "[done] status=dry-run written=100 skipped=0 calc-errors=0 post-failures=0 unservable=0 total=100 session-date=2026-12-21 session-symbols=97\n";
const SKIPPED = "[done] status=skipped written=0 calc-errors=0 post-failures=0 unservable=0 total=0\n";
const GOOD = "[done] status=ok written=2000 skipped=0 calc-errors=0 post-failures=0 unservable=25 total=1033 session-date=2026-12-21 session-symbols=991 stale-symbols=17\n";
// The harness portal has 100 active symbols and 97 complete ones.
const ENV = {
  NODE_ENV: "test" as const,
  PORTAL_URL: "https://portal.example",
  HYDRATION_PUSH_SECRET: "hydrate-only",
  ALPACA_API_KEY: "key",
  ALPACA_API_SECRET: "secret",
  SOURCE_DATABASE_URL: "source",
  COCKROACH_DATABASE_URL: "target",
};
const REGULAR = { open: "09:30", close: "16:00" };
const MIDDAY = new Date("2026-12-21T17:30:00Z"); // 12:30 New York
const EVENING = new Date("2026-12-21T23:30:00Z"); // 18:30 New York

function harness(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const childEnvs: Record<string, string>[] = [];
  const copyStep = vi.fn(async () => { calls.push("copy"); });
  const run = vi.fn(async (script: string, args: string[], env: Record<string, string>) => {
    calls.push([script, ...args].join(" "));
    childEnvs.push(env);
    return args.includes("--dry-run") ? DRY : GOOD;
  });
  const options = {
    env: { ...ENV, ENABLE_HYDRATION_WRITES: "true" },
    now: EVENING,
    run,
    sessionFor: async () => REGULAR,
    latestBarDate: async () => "2026-12-21",
    coverageForSession: async (_env: unknown, barDate: string, final: boolean) => ({ barDate, final, active: 100, covered: 97, complete: 97 }),
    checkPortal: async () => {},
    copyStep,
    ...overrides,
  };
  return { calls, childEnvs, copyStep, options };
}

describe("runHydration", () => {
  it("runs hydrate, bars, engine, then the Cockroach copy last when forced outside a session", async () => {
    const h = harness({ args: ["--force"] });
    await runHydration(h.options);
    expect(h.calls).toEqual([
      "scripts/hydrate-local.mjs",
      "scripts/engine-bars.mjs",
      "scripts/engine-run.mjs --mode=shadow",
      "copy",
    ]);
    expect(h.copyStep).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false, full: false }));
  });

  it("asks for the partial bar while the session is open", async () => {
    const h = harness({ now: MIDDAY });
    await runHydration(h.options);
    expect(h.calls[0]).toBe("scripts/hydrate-local.mjs --intraday");
  });

  it.each([
    ["scripts/hydrate-local.mjs", 1],
    ["scripts/engine-bars.mjs", 2],
    ["scripts/engine-run.mjs", 3],
  ])("stops when %s fails", async (failing, stepsStarted) => {
    const h = harness({ args: ["--force"] });
    const run = vi.fn(async (script: string) => {
      if (script === failing) throw new Error("boom");
      return GOOD;
    });
    await expect(runHydration({ ...h.options, run })).rejects.toThrow("boom");
    expect(run).toHaveBeenCalledTimes(stepsStarted);
    expect(h.copyStep).toHaveBeenCalledTimes(1);
  });

  it("fails the job when the copy fails", async () => {
    const h = harness({ copyStep: async () => { throw new Error("copy failed"); }, args: ["--force"] });
    await expect(runHydration(h.options)).rejects.toThrow("copy failed");
  });

  it("is a dry run unless writes are switched on", async () => {
    const h = harness({ env: { ...ENV, ENABLE_HYDRATION_WRITES: "false" }, args: ["--force"] });
    await runHydration(h.options);
    expect(h.calls).toEqual(["scripts/hydrate-local.mjs --dry-run", "scripts/engine-bars.mjs --dry-run", "copy"]);
    expect(h.copyStep).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it("marks the host as gcp and keeps database URLs from the portal scripts", async () => {
    const h = harness({ now: MIDDAY });
    await runHydration(h.options);
    expect(h.childEnvs.length).toBeGreaterThan(0);
    for (const env of h.childEnvs) {
      expect(env.HOST).toBe("gcp");
      expect(env).not.toHaveProperty("SOURCE_DATABASE_URL");
      expect(env).not.toHaveProperty("COCKROACH_DATABASE_URL");
      expect(env).not.toHaveProperty("HYDRATION_PUSH_SECRET");
      expect(env.PORTAL_PUSH_SECRET).toBe("hydrate-only");
    }
  });

  it("stops before any write when a setting is missing", async () => {
    const h = harness({ env: { ...ENV, ENABLE_HYDRATION_WRITES: "true", COCKROACH_DATABASE_URL: "" } });
    await expect(runHydration(h.options)).rejects.toThrow("COCKROACH_DATABASE_URL is not set");
    expect(h.calls).toEqual([]);
  });
});

describe("newestBarIsPartial", () => {
  const early = { open: "09:30", close: "13:00" };
  it.each([
    ["before the open", "2026-12-21T14:29:00Z", REGULAR, false],
    ["at the open", "2026-12-21T14:30:00Z", REGULAR, true],
    ["within the SIP delay after the close", "2026-12-21T21:14:00Z", REGULAR, true],
    ["once the close has settled", "2026-12-21T21:15:00Z", REGULAR, false],
    ["after an early close", "2026-12-24T19:00:00Z", early, false],
    ["on a closed day", "2026-12-25T17:00:00Z", null, false],
    ["in summer time", "2026-07-01T13:30:00Z", REGULAR, true],
  ])("%s", (_label, at, session, expected) => {
    expect(newestBarIsPartial(session, new Date(at))).toBe(expected);
  });
});

describe("slotFor and the three weekday slots", () => {
  const early = { open: "09:30", close: "13:00" };
  it.each([
    ["a holiday", "2026-12-25T17:05:00Z", null, "closed"],
    ["before the open", "2026-12-21T14:00:00Z", REGULAR, "before-open"],
    ["9:35 readiness", "2026-12-21T14:35:00Z", REGULAR, "readiness"],
    ["9:50 intraday", "2026-12-21T14:50:00Z", REGULAR, "intraday"],
    ["12:20 intraday", "2026-12-21T17:20:00Z", REGULAR, "intraday"],
    ["16:20 after session", "2026-12-21T21:20:00Z", REGULAR, "after-session"],
    ["after close plus SIP delay", "2026-12-21T21:30:00Z", REGULAR, "after-session"],
    ["after an early close", "2026-12-24T18:30:00Z", early, "after-session"],
  ])("%s", (_label, at, session, expected) => {
    expect(slotFor(session, new Date(at))).toBe(expected);
  });

  it("skips a holiday before anything is fetched", async () => {
    const h = harness({ now: new Date("2026-12-25T17:05:00Z"), sessionFor: async () => null });
    expect(await runHydration(h.options)).toEqual({ slot: "closed", ran: false });
    expect(h.calls).toEqual(["copy"]);
  });

  it("reports a no-write skip at 9:35 rather than copying yesterday", async () => {
    const h = harness({ now: new Date("2026-12-21T14:35:00Z") });
    expect(await runHydration(h.options)).toEqual({ slot: "readiness", ran: false });
    expect(h.calls).toEqual(["copy"]);
  });

  it("skips a run before the open", async () => {
    const before = harness({ now: new Date("2026-12-21T14:00:00Z") });
    await runHydration(before.options);
    expect(before.calls).toEqual(["copy"]);
  });

  it("at 16:20 runs the full chain and copies last", async () => {
    const h = harness({ now: new Date("2026-12-21T21:20:00Z") });
    expect(await runHydration(h.options)).toEqual({ slot: "after-session", ran: true, mode: "settled" });
    expect(h.calls).toEqual([
      "scripts/hydrate-local.mjs",
      "scripts/engine-bars.mjs",
      "scripts/engine-run.mjs --mode=shadow",
      "copy",
    ]);
  });

  it.each([
    ["9:50", new Date("2026-12-21T14:50:00Z")],
    ["12:20", new Date("2026-12-21T17:20:00Z")],
  ])("at %s fetches intraday, skips the engine, and copies last", async (_slot, now) => {
    const h = harness({ now });
    expect(await runHydration(h.options)).toEqual({ slot: "intraday", ran: true, mode: "intraday" });
    expect(h.calls).toEqual(["scripts/hydrate-local.mjs --intraday", "copy"]);
  });

  it("still copies when the intraday fetch fails", async () => {
    const h = harness({ now: MIDDAY });
    const run = async () => { throw new Error("boom"); };
    await expect(runHydration({ ...h.options, run })).rejects.toThrow("boom");
    expect(h.copyStep).toHaveBeenCalledTimes(1);
  });

  it.each([MIDDAY, EVENING])("does not continue after a skipped child at %s", async (now) => {
    const run = vi.fn(async () => SKIPPED);
    const h = harness({ run, now });
    expect(await runHydration(h.options)).toEqual({ slot: now === MIDDAY ? "intraday" : "after-session", ran: false });
    expect(run).toHaveBeenCalledTimes(1);
    expect(h.copyStep).toHaveBeenCalledTimes(1);
  });

  it("stops the close chain when the child succeeded using stale data", async () => {
    const h = harness({ latestBarDate: async () => "2026-12-18" });
    await expect(runHydration(h.options)).rejects.toThrow("stale");
    expect(h.calls).toEqual(["scripts/hydrate-local.mjs", "copy"]);
  });

  it("lets a partial live receipt reach date and session coverage checks", async () => {
    const partial = "[done] status=partial written=97 skipped=3 calc-errors=0 post-failures=0 unservable=0 total=100\n";
    const run = vi.fn(async () => partial);
    const h = harness({ run, coverageForSession: async (_env: unknown, barDate: string, final: boolean) => ({ barDate, final, active: 100, covered: 100, complete: 100 }) });
    await expect(runHydration(h.options)).resolves.toMatchObject({ ran: true, mode: "settled" });
    expect(run).toHaveBeenCalledTimes(3);
    expect(h.copyStep).toHaveBeenCalledTimes(1);
  });

  it("stops the close chain before the engine if final session coverage is thin", async () => {
    const coverageForSession = vi.fn(async (_env, barDate, final) => ({ barDate, final, active: 100, covered: 90 }));
    const h = harness({ coverageForSession });
    await expect(runHydration(h.options)).rejects.toThrow("insufficient portal session coverage");
    expect(coverageForSession.mock.calls[0].slice(1)).toEqual(["2026-12-21", true]);
    expect(h.calls).toEqual(["scripts/hydrate-local.mjs", "copy"]);
  });

  it("does not call an outdated dry-run receipt successful", async () => {
    const h = harness({ env: { ...ENV, ENABLE_HYDRATION_WRITES: "false" }, run: async () => DRY.replace("2026-12-21", "2026-12-18") });
    await expect(runHydration(h.options)).rejects.toThrow("dry-run coverage");
    expect(h.copyStep).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it("passes --dry-run to the intraday fetch while writes are off", async () => {
    const h = harness({ now: MIDDAY, env: { ...ENV, ENABLE_HYDRATION_WRITES: "false" } });
    await runHydration(h.options);
    expect(h.calls).toEqual(["scripts/hydrate-local.mjs --intraday --dry-run", "copy"]);
    expect(h.copyStep).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it("keeps the three schedule times in Terraform and copies partial cards", () => {
    const variables = readFileSync(join(process.cwd(), "infra/slots/new-pipeline/variables.tf"), "utf8");
    const hydration = readFileSync(join(process.cwd(), "infra/slots/new-pipeline/hydration.tf"), "utf8");
    for (const cron of ['"50 9 * * 1-5"', '"20 12 * * 1-5"', '"20 16 * * 1-5"']) expect(variables).toContain(cron);
    expect(variables).not.toContain('"0 10 * * 1-5"');
    expect(hydration).toContain('toset(["morning", "midday", "close"])');
    const cards = TABLES.find((t) => t.name === "ticker_cards");
    expect(selectSql(cards!, ["ticker"], null)).not.toContain("is_final");
  });
});

describe("hydrationProblem", () => {
  const line = (fields: string) => `[done] ${fields}\n`;
  it.each([
    ["a good run", GOOD, null],
    ["a closed session", SKIPPED, "hydration skipped"],
    ["cards already current", line("status=ok written=0 skipped=2000 calc-errors=0 post-failures=0 unservable=0 total=1000"), null],
    ["no result line", "started\n", "[done]"],
    ["a failed status", line("status=fail written=10 skipped=0 calc-errors=0 post-failures=90 unservable=0 total=100"), "status is fail"],
    ["nothing written", line("status=partial written=0 skipped=5 calc-errors=1 post-failures=0 unservable=0 total=100"), "wrote no cards"],
    ["a vendor outage", line("status=partial written=10 skipped=0 calc-errors=0 post-failures=0 unservable=51 total=100"), "unservable"],
  ])("%s", (_label, log, expected) => {
    const problem = hydrationProblem(log);
    if (expected === null) expect(problem).toBeNull();
    else expect(problem).toContain(expected);
  });
});

describe("Cockroach copy", () => {
  const cards = TABLES.find((table) => table.name === "ticker_cards")!;

  it("copies hydration and engine tables only, parents first", () => {
    expect(TABLES.map((table) => table.name)).toEqual([
      "ticker_universe", "ticker_cards", "daily_bars", "engine_runs", "engine_structure",
      "engine_detector_hits", "engine_forward_returns", "pipeline_run_log",
    ]);
  });

  it("uses each table's real primary key", () => {
    const schema = readFileSync("lib/db/schema.sql", "utf8");
    for (const table of TABLES) {
      const body = new RegExp(`CREATE TABLE IF NOT EXISTS ${table.name} \\(([\\s\\S]*?)\\n\\);`).exec(schema)![1];
      const composite = /^\s*PRIMARY KEY \(([^)]+)\)/m.exec(body)?.[1].split(",").map((c) => c.trim());
      const single = /^\s*(\w+)\s.*PRIMARY KEY/m.exec(body)?.[1];
      expect(table.key, table.name).toEqual(composite ?? [single]);
      if (table.newest) expect(body, table.name).toMatch(new RegExp(`^\\s*${table.newest}\\s`, "m"));
    }
  });

  it("reads from the backup's newest row, or everything without one", () => {
    expect(selectSql(cards, ["ticker"], "2026-12-18")).toContain(`"computed_at" >= $1::timestamptz - interval '2 days'`);
    expect(selectSql(cards, ["ticker"], null)).not.toContain("WHERE");
  });

  it("writes only changed rows and never an older one", () => {
    const sql = upsertSql(cards, ["ticker", "horizon", "score", "computed_at"], 2);
    expect(sql).toContain("($1, $2, $3, $4), ($5, $6, $7, $8)");
    expect(sql).toContain('"ticker_cards"."score" IS DISTINCT FROM excluded."score"');
    expect(sql).toContain('"ticker_cards"."computed_at" < excluded."computed_at"');
  });

  it("reads the exact keys and verifies contents or a strictly newer backup row", () => {
    const query = readbackSql(cards, ["ticker", "horizon", "computed_at", "price"], 1);
    expect(query).toContain('stored."ticker" = $1 AND stored."horizon" = $2');
    expect(query).toContain('stored."computed_at" > $3');
    expect(query).toContain('stored."price" IS NOT DISTINCT FROM $4');
  });

  it("rolls back a batch on readback mismatch instead of committing partial truth", async () => {
    const query = vi.fn(async (sql: string) => ({ rows: sql.startsWith("SELECT") ? [{ matched: 0 }] : [], rowCount: 1 }));
    const row = { ticker: "AAA", horizon: "daily", computed_at: "2026-12-21T21:00:00Z", price: "90" };
    await expect(writeVerifiedBatch({ query }, cards, Object.keys(row), [row])).rejects.toThrow("batch rolled back");
    expect(query.mock.calls.map(([sql]) => sql.split(" ")[0])).toEqual(["BEGIN", "INSERT", "SELECT", "ROLLBACK"]);
  });

  it.each([
    ["behind the backup", "2026-12-18", "2026-12-21", "newer than the source"],
    ["empty", null, null, "no cards"],
  ])("refuses a source that is %s", (_label, source, target, message) => {
    expect(() => assertSourceIsNewest(source, target)).toThrow(message);
  });

  it("refuses an old source that shares the backup's latest session", async () => {
    const db = (current: boolean, newest: string | null) => ({ query: async (sql: string) => ({
      rows: [sql.includes("AS latest") ? { latest: "2026-12-21" } : sql.includes("AS current") ? { current } : { newest }],
    }) });
    await expect(assertSourceIsCurrent(db(false, null), db(true, "2026-12-21 21:30:00+00"))).rejects.toThrow("older than the backup's");
    await expect(assertSourceIsCurrent(db(true, null), db(true, "2026-12-21 21:30:00+00"))).resolves.toBeUndefined();
    await expect(assertSourceIsCurrent(db(false, null), db(true, null))).resolves.toBeUndefined();
  });

  it.each(["engine_detector_hits", "pipeline_run_log"])("takes the source's version of a %s row revised in place", (name) => {
    const table = TABLES.find((t) => t.name === name)!;
    const columns = [...new Set([...table.key, table.newest!, "content"])];
    expect(table.whole).toBe(true);
    expect(upsertSql(table, columns, 1)).not.toContain(`"${table.newest}" <`);
    expect(readbackSql(table, columns, 1)).not.toContain(`"${table.newest}" >`);
  });

  it("accepts backup rows only when they restore to the source values", async () => {
    const row = { ticker: "AAA", horizon: "t1", computed_at: "2026-12-21T21:00:00Z", score: "9" };
    const columns = Object.keys(row);
    const sourceSql: string[] = [];
    const answer = (matched: number) => ({ query: async (sql: string) => { sourceSql.push(sql); return { rows: [{ matched }] }; } });
    const target = { query: async () => ({ rows: [row] }) };
    await expect(assertRestorable(answer(1), target, cards, columns, [row])).resolves.toBeUndefined();
    // Exact equality: a "newer" value does not count as restorable.
    expect(sourceSql[0]).not.toContain('stored."computed_at" >');
    await expect(assertRestorable(answer(0), target, cards, columns, [row])).rejects.toThrow("would not restore");
    await expect(assertRestorable(answer(1), { query: async () => ({ rows: [] }) }, cards, columns, [row]))
      .rejects.toThrow("would not restore");
  });

  it("refuses a role that can write production", async () => {
    const queries: string[] = [];
    const source = { query: async (sql: string) => { queries.push(sql); return { rows: [{ writable: true }] }; } };
    const target = { query: vi.fn() };
    await expect(copyBetween(source, target)).rejects.toThrow("read-only role");
    expect(target.query).not.toHaveBeenCalled();
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  it("accepts only Neon to the nwf_backup database, and never echoes a URL", () => {
    const neon = "postgresql://u:hunter2@ep-x.us-east-1.aws.neon.tech/neondb";
    const crdb = "postgresql://u:hunter2@c.aws-us-east-1.cockroachlabs.cloud:26257/nwf_backup?sslmode=verify-full";
    expect(() => assertEndpoints(neon, crdb)).not.toThrow();
    for (const [source, target] of [
      [crdb, crdb],
      [neon, neon],
      [neon, crdb.replace("nwf_backup", "defaultdb")],
      [neon, crdb.replace("verify-full", "disable")],
      [neon, "hunter2 not a url"],
    ]) {
      let message = "";
      try { assertEndpoints(source, target); } catch (error) { message = (error as Error).message; }
      expect(message).not.toBe("");
      expect(message).not.toContain("hunter2");
    }
  });
});

describe("hydration image", () => {
  it("ships every file the job imports, and no env file", () => {
    const context = mkdtempSync(join(tmpdir(), "hydration-image-"));
    try {
      execFileSync("bash", ["deploy/hydration-job/build-image.sh"], { env: { ...process.env, STAGE_ONLY: context } });
      const files = (readdirSync(context, { recursive: true }) as string[]).filter((f) => /\.\w+$/.test(f) || f.endsWith("Dockerfile"));
      expect(files.some((f) => f.includes(".env"))).toBe(false);
      for (const file of files.filter((f) => f.endsWith(".mjs"))) {
        const source = readFileSync(join(context, file), "utf8");
        for (const [, relative] of source.matchAll(/from "(\.[^"]+)"/g)) {
          expect(files, `${file} imports ${relative}`).toContain(join(file, "..", relative));
        }
      }
    } finally {
      rmSync(context, { recursive: true, force: true });
    }
  });
});

describe("GitHub cron switch", () => {
  it("skips only scheduled runs, and only after the switch is flipped", () => {
    const workflow = readFileSync(".github/workflows/hydrate-universe.yml", "utf8");
    expect(workflow).toContain("if: github.event_name != 'schedule' || vars.HYDRATION_HOST != 'cloud-run'");
    const engine = readFileSync(".github/workflows/engine-nightly.yml", "utf8");
    expect(engine).toContain("github.event_name == 'workflow_dispatch' || (vars.HYDRATION_HOST != 'cloud-run' && github.event.workflow_run.conclusion == 'success')");
    const terraform = readFileSync("infra/slots/new-pipeline/hydration.tf", "utf8");
    expect(terraform).toContain('value = tostring(var.hydration_live)');
    const backup = readFileSync("infra/slots/new-pipeline/backup.tf", "utf8");
    expect(backup).not.toContain("local.hydration_enabled");
    expect(terraform).toContain('paused    = !(var.hydration_live && var.hydration_schedules_active)');
  });
});

describe("the copy does not depend on hydration", () => {
  const LIVE = { ...ENV, ENABLE_HYDRATION_WRITES: "true" };

  it.each([
    ["the calendar is down", { sessionFor: async () => { throw new Error("calendar down"); } }, "calendar down"],
    ["the portal check fails", { checkPortal: async () => { throw new Error("rolled back"); } }, "rolled back"],
  ])("copies and writes nothing else when %s", async (_label, override, message) => {
    const h = harness(override);
    await expect(runHydration(h.options)).rejects.toThrow(message);
    expect(h.calls).toEqual(["copy"]);
  });

  it("reports both failures", async () => {
    const h = harness({ run: async () => { throw new Error("boom"); }, copyStep: async () => { throw new Error("no route"); } });
    await expect(runHydration(h.options)).rejects.toThrow("boom; backup copy failed: no route");
  });

  it("backs up with only the two database URLs", async () => {
    const env = { NODE_ENV: "test" as const, SOURCE_DATABASE_URL: "source", COCKROACH_DATABASE_URL: "target", ENABLE_BACKUP_WRITES: "true" };
    const h = harness({ env, args: ["--backup-only", "--full-copy"] });
    await expect(runHydration(h.options)).resolves.toEqual({ ran: true, mode: "backup-only" });
    expect(h.calls).toEqual(["copy"]);
    expect(h.copyStep).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false, full: true }));
  });

  it("fails a settled run that is missing expected final cards, after engine and copy", async () => {
    const h = harness({
      env: LIVE,
      coverageForSession: async (_env: unknown, barDate: string, final: boolean) =>
        ({ barDate, final, active: 1033, covered: 991, complete: 990 }),
    });
    await expect(runHydration(h.options)).rejects.toThrow("43 active symbols lack final cards");
    expect(h.calls).toEqual(["scripts/hydrate-local.mjs", "scripts/engine-bars.mjs", "scripts/engine-run.mjs --mode=shadow", "copy"]);
  });

  it("accepts symbols the feed has no bar for this session", async () => {
    // Production on 2026-12-23: 1033 active, 25 unservable, 17 with only old bars.
    const h = harness({ coverageForSession: async (_env: unknown, barDate: string, final: boolean) => ({ barDate, final, active: 1033, covered: 991, complete: 991 }) });
    await expect(runHydration(h.options)).resolves.toMatchObject({ mode: "settled" });
  });

  it("fails when the portal does not report completeness", async () => {
    const h = harness({ coverageForSession: async (_env: unknown, barDate: string, final: boolean) => ({ barDate, final, active: 100, covered: 100 }) });
    await expect(runHydration(h.options)).rejects.toThrow("unknown active symbols lack final cards");
  });
});

describe("portal compatibility check", () => {
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it.each([
    ["rejects the credential", 401, {}, "returned 401"],
    ["is an older version", 200, { ok: true, tickers: [] }, "does not support hydration contract"],
    ["was given the full push secret", 200, { hydrationContract: 1, caller: "push" }, "separate hydration-only"],
  ])("stops before any script when the portal %s", async (_label, status, body, message) => {
    const request = answer(status, body);
    vi.stubGlobal("fetch", request);
    try {
      const h = harness({ checkPortal: undefined });
      await expect(runHydration(h.options)).rejects.toThrow(message);
      expect(h.calls).toEqual(["copy"]);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
