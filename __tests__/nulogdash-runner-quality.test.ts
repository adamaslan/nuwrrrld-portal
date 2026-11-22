import { afterEach, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

// Drives the real runner (scripts/nulogdash.mjs) with no quality artifact on
// disk, against a loopback stub that answers every probe 200. The child gets
// a scrubbed environment: no Clerk key, no MCP URL, no database URL, so the
// run cannot reach a credential or a live service.

const NEWS_METRIC_IDS = [
  "coverage", "hit_rate", "hit_rate_lo", "hit_rate_hi", "rank_ic", "ic_tstat", "icir",
  "decile_spread", "monotonicity", "brier", "delta_ic_h5", "delta_ic_h1", "delta_ic_h20",
];

const roots: string[] = [];
let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function startStub(): Promise<number> {
  return new Promise((resolve) => {
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
    server.listen(0, "127.0.0.1", () => resolve((server!.address() as { port: number }).port));
  });
}

function runRunner(cwd: string, baseUrl: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(process.cwd(), "scripts/nulogdash.mjs")], {
      cwd,
      env: { PATH: process.env.PATH ?? "", NULOGDASH_BASE_URL: baseUrl } as unknown as NodeJS.ProcessEnv,
      stdio: "ignore" as const,
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error("runner timed out")); }, 120_000);
    child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
    child.on("error", reject);
  });
}

describe("runner quality evidence without a quality artifact", () => {
  it("writes the named news metrics as missing, not as an unsupported-version result", async () => {
    const root = mkdtempSync(join(tmpdir(), "nld-runner-"));
    roots.push(root);
    mkdirSync(join(root, "docs"));
    copyFileSync(join(process.cwd(), "docs/nulogdash-inventory.json"), join(root, "docs/nulogdash-inventory.json"));

    const port = await startStub();
    await runRunner(root, `http://127.0.0.1:${port}`);

    const latest = JSON.parse(readFileSync(join(root, ".nulogdash/latest.json"), "utf8"));
    const quality = latest.qualityEvaluation;

    expect(quality.schemaVersion).toBe("nulogdash-quality/v1");
    expect(quality.metrics.map((metric: { id: string }) => metric.id)).toEqual(NEWS_METRIC_IDS);
    for (const metric of quality.metrics) {
      expect(metric.verdict).toBe("missing");
      expect(metric.observed).toBeNull();
    }
    expect(quality.metrics.find((metric: { id: string }) => metric.id === "delta_ic_h5").valueState).toBe("null");
    expect(quality.workload.verdict).toBe("missing");
    expect(quality.displayReason).toMatch(/not recovered/i);
    expect(latest.transportOutcome.pass + latest.transportOutcome.fail + latest.transportOutcome.blocked + latest.transportOutcome.not_run).toBe(latest.results.length);
  }, 150_000);
});
