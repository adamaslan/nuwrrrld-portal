import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isHydrationCaller, requireHydrationAccess, requirePushSecret } from "@/lib/pipeline-auth";

const request = (token: string) =>
  new NextRequest("https://portal.example/api", { headers: { authorization: `Bearer ${token}` } });

describe("the hydration credential", () => {
  beforeEach(() => {
    vi.stubEnv("PORTAL_PUSH_SECRET", "full");
    vi.stubEnv("HYDRATION_PUSH_SECRET", "limited");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("opens hydration routes and nothing else", () => {
    expect(requireHydrationAccess(request("limited"), "t")).toBeNull();
    expect(requireHydrationAccess(request("full"), "t")).toBeNull();
    expect(requireHydrationAccess(request("other"), "t")?.status).toBe(401);
    expect(requirePushSecret(request("limited"), "t")?.status).toBe(401);
  });

  it("does not count when it is a copy of the full secret, or unset", () => {
    vi.stubEnv("HYDRATION_PUSH_SECRET", "full");
    expect(isHydrationCaller(request("full"))).toBe(false);
    vi.stubEnv("HYDRATION_PUSH_SECRET", "");
    expect(isHydrationCaller(request(""))).toBe(false);
  });

  it("is accepted by exactly the four routes the job calls", () => {
    const api = join(process.cwd(), "app/api");
    const users = (readdirSync(api, { recursive: true }) as string[])
      .filter((f) => f.endsWith("route.ts"))
      .filter((f) => /HydrationAccess|HydrationCaller|HYDRATION_PUSH_SECRET/.test(readFileSync(join(api, f), "utf8")))
      .sort();
    expect(users).toEqual([
      "pipeline/daily-bars/route.ts",
      "pipeline/engine-label/route.ts",
      "pipeline/engine-run/route.ts",
      "pipeline/hydrate-universe/route.ts",
    ]);
  });
});
