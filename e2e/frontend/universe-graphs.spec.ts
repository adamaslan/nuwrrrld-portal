import { test, expect } from "@playwright/test";

/**
 * /scans/universe against the running app. Checks the page's own contract, not
 * the numbers: it always states a data state, it is never indexed, and when it
 * has data it names the run lineage. Runs against the dev server like the other
 * frontend specs, so it needs DATABASE_URL and the auth storage state; it is
 * blocked (not failed) without them.
 */

test.describe("Universe graphs — /scans/universe", () => {
  test("always states a data state, is noindex, and names its heading", async ({ page }) => {
    await page.goto("/scans/universe");

    await expect(page.getByRole("heading", { level: 1, name: "Universe graphs" })).toBeVisible();

    const state = page.locator("p.universe-state[data-state]");
    await expect(state).toHaveCount(1);
    const value = await state.getAttribute("data-state");
    expect(["fresh", "stale", "partial", "missing"]).toContain(value);

    const robots = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robots, "universe graphs must not be indexed").toContain("noindex");
  });

  test("when the page has data, it names one run or a count of runs", async ({ page }) => {
    await page.goto("/scans/universe");

    const lineage = page.getByTestId("run-lineage");
    if ((await lineage.count()) === 0) {
      test.skip(true, "no stock cards in the database: nothing to attribute to a run");
    }
    await expect(lineage).toHaveText(/Source run \S+|\d+ source runs/);
  });
});
