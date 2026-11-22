import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// The report's "accepted response" sentence and cards must count only probes
// that matched their accepted-response contract. A failed probe is shown in
// its own count and is not part of that figure.

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const row = (feature: string, status: "pass" | "fail" | "blocked") => ({
  feature, label: feature, entrypoints: [`/api/${feature}`], tier: "api", dependencies: [],
  latencyMs: 1, status, reason: status === "pass" ? null : "fixture reason",
});

describe("nulogdash report coverage wording", () => {
  it("does not count a failed probe as an accepted response", () => {
    const root = mkdtempSync(join(tmpdir(), "nld-report-"));
    roots.push(root);
    mkdirSync(join(root, ".nulogdash"));
    const run = {
      runId: "fixture-coverage", runAt: "2026-11-21T19:00:00Z", gitSha: "fixture", branch: "fixture",
      baseUrl: "http://127.0.0.1:1", tiers: ["api"], syntheticFixture: true,
      results: [row("alpha", "pass"), row("beta", "fail"), row("gamma", "blocked")],
      excluded: [], driftWarnings: [],
    };
    writeFileSync(join(root, ".nulogdash/latest.json"), JSON.stringify(run));

    const child = spawnSync(process.execPath, [join(process.cwd(), "scripts/nulogdash-report.mjs"), "--out-dir", "out"], {
      cwd: root,
      env: { PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv,
    });
    expect(child.status).toBe(0);

    const html = readFileSync(join(root, "out", readdirSync(join(root, "out")).find((name) => name.endsWith(".html"))!), "utf8");
    expect(html).toContain("<b>1 of 3</b> endpoint probes returned an accepted response");
    expect(html).toContain('<div class="v">33%</div>');
  });
});
