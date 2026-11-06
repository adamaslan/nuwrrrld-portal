import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WORKFLOWS = ".github/workflows";
const read = (name: string) => readFileSync(`${WORKFLOWS}/${name}`, "utf8");
const withoutComments = (yaml: string) =>
  yaml.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");

// Text slice of the top-level `on:` block (up to the next top-level key).
function triggers(yaml: string): string {
  const match = yaml.match(/^on:\n((?:[ \t]+.*\n|\n)*)/m);
  if (!match) throw new Error("no top-level `on:` block found");
  return match[1];
}

describe("live-provider smoke is a diagnostic, not an app merge gate", () => {
  const smoke = withoutComments(read("live-smoke.yml"));
  const on = triggers(smoke);

  it("has no pull_request or push trigger, so app PRs never call providers", () => {
    expect(on).not.toMatch(/^\s*pull_request(_target)?:/m);
    expect(on).not.toMatch(/^\s*push:/m);
  });

  it("stays available weekly and on demand", () => {
    expect(on).toMatch(/^\s*schedule:/m);
    expect(on).toMatch(/cron:\s*'35 7 \* \* 1'/);
    expect(on).toMatch(/^\s*workflow_dispatch:/m);
  });

  it("still reports failures honestly", () => {
    expect(smoke).not.toMatch(/continue-on-error/);
    expect(smoke).not.toMatch(/\|\|\s*true/);
    expect(smoke).toMatch(/OPENROUTER_API_KEY secret missing/);
    expect(smoke).toMatch(/vitest run --project live __tests__\/live\/model-chain\.live\.test\.ts/);
  });

  it("is the only workflow that runs the live vitest project", () => {
    const offenders = readdirSync(WORKFLOWS)
      .filter((f) => /\.ya?ml$/.test(f) && f !== "live-smoke.yml")
      .filter((f) => /--project live|test:live/.test(withoutComments(read(f))));
    expect(offenders).toEqual([]);
  });
});

describe("blocking app CI keeps the deterministic tests", () => {
  it("npm test (unit + components) is still run by ci.yml and excludes live tests", () => {
    expect(read("ci.yml")).toMatch(/run:\s*npm test\b/);
    expect(readFileSync("vitest.config.ts", "utf8")).toMatch(/exclude:\s*\["__tests__\/live\/\*\*"/);
  });
});
