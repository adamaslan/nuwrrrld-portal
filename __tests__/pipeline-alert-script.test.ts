/**
 * scripts/pipeline-alert.sh with `gh` and `curl` replaced by recording stubs.
 *
 * The contract being protected: one issue per pipeline (not per run), repeat
 * failures become comments, recovery closes, and a phone push fires on the
 * first failure and every third — never on every one.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(process.cwd(), "scripts/pipeline-alert.sh");
const RUN_URL = "https://github.com/o/r/actions/runs/1";

let dir: string;

/** gh stub: `list` answers from OPEN_NUMBER, `view` answers COMMENT_COUNT, all calls are logged. */
function installStubs() {
  const log = join(dir, "calls.log");
  writeFileSync(
    join(dir, "gh"),
    `#!/usr/bin/env bash
echo "gh $*" >> "${log}"
case "$2" in
  list) [ -n "$OPEN_NUMBER" ] && echo "$OPEN_NUMBER" ;;
  view) echo "$COMMENT_COUNT" ;;
esac
exit 0
`,
  );
  writeFileSync(join(dir, "curl"), `#!/usr/bin/env bash\necho "curl $*" >> "${log}"\nexit 0\n`);
  chmodSync(join(dir, "gh"), 0o755);
  chmodSync(join(dir, "curl"), 0o755);
  return log;
}

function run(args: string[], env: Record<string, string> = {}) {
  const log = installStubs();
  rmSync(log, { force: true }); // one call log per run, or earlier runs leak into later assertions
  const result = spawnSync("bash", [SCRIPT, ...args], {
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GH_TOKEN: "x",
      GITHUB_REPOSITORY: "o/r",
      OPEN_NUMBER: "",
      COMMENT_COUNT: "0",
      ...env,
    },
    encoding: "utf8",
  });
  let calls: string[] = [];
  try {
    calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  } catch {
    /* no calls */
  }
  return { status: result.status, calls, stderr: result.stderr };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pipeline-alert-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("pipeline-alert.sh", () => {
  it("opens one issue with a stable, undated title when none is open", () => {
    const r = run(["failure", "grounding-pack", RUN_URL]);
    expect(r.status).toBe(0);
    const create = r.calls.find((c) => c.startsWith("gh issue create"));
    expect(create).toContain("--title [pipeline] grounding-pack");
    expect(create).toContain("--label pipeline-failure");
    expect(r.calls.some((c) => c.startsWith("gh issue comment"))).toBe(false);
  });

  it("comments instead of opening a second issue when one is already open", () => {
    const r = run(["failure", "grounding-pack", RUN_URL], { OPEN_NUMBER: "42", COMMENT_COUNT: "1" });
    expect(r.calls.some((c) => c.startsWith("gh issue create"))).toBe(false);
    const comment = r.calls.find((c) => c.startsWith("gh issue comment 42"));
    expect(comment).toContain("Failure #3");
  });

  it("pings ntfy on the first failure when a topic is set", () => {
    const r = run(["failure", "p", RUN_URL], { NTFY_TOPIC: "nwf-test" });
    expect(r.calls.some((c) => c.includes("https://ntfy.sh/nwf-test"))).toBe(true);
  });

  it("pings ntfy on every 3rd failure but not the 2nd or 4th", () => {
    const second = run(["failure", "p", RUN_URL], { OPEN_NUMBER: "7", COMMENT_COUNT: "0", NTFY_TOPIC: "t" });
    const third = run(["failure", "p", RUN_URL], { OPEN_NUMBER: "7", COMMENT_COUNT: "1", NTFY_TOPIC: "t" });
    const fourth = run(["failure", "p", RUN_URL], { OPEN_NUMBER: "7", COMMENT_COUNT: "2", NTFY_TOPIC: "t" });
    expect(second.calls.some((c) => c.startsWith("curl"))).toBe(false);
    expect(third.calls.some((c) => c.startsWith("curl"))).toBe(true);
    expect(fourth.calls.some((c) => c.startsWith("curl"))).toBe(false);
  });

  it("never calls ntfy when no topic is configured", () => {
    const r = run(["failure", "p", RUN_URL]);
    expect(r.calls.some((c) => c.startsWith("curl"))).toBe(false);
  });

  it("closes the open issue on recovery", () => {
    const r = run(["recovery", "p", RUN_URL], { OPEN_NUMBER: "9" });
    const close = r.calls.find((c) => c.startsWith("gh issue close 9"));
    expect(close).toContain("--reason completed");
  });

  it("recovery with nothing open is a clean no-op", () => {
    const r = run(["recovery", "p", RUN_URL]);
    expect(r.status).toBe(0);
    expect(r.calls.some((c) => c.startsWith("gh issue close"))).toBe(false);
  });

  it("rejects an unknown mode", () => {
    expect(run(["bogus", "p", RUN_URL]).status).toBe(2);
  });

  it("DRY_RUN touches nothing", () => {
    const r = run(["failure", "p", RUN_URL], { DRY_RUN: "1" });
    expect(r.calls.some((c) => c.startsWith("gh issue create"))).toBe(false);
  });
});
