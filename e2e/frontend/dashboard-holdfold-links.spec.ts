import { expect, test } from "@playwright/test";

/**
 * The dashboard's Top Movers list uses the first four Hold/Fold verdicts, and
 * the full Hold/Fold index exposes the same ticker-detail destination. Keep a
 * browser-level check on those real links: the unit regression protects the
 * stored-card fallback, while this catches a route/render mismatch.
 *
 * The Top Movers flag is currently dark-launched off, so this spec exercises
 * the first four rows on the Pro-only Hold/Fold index without changing the
 * flag. Both the index and detail route are read-only; the test does not run
 * the Analyze action or mutate the watchlist.
 */
test("Hold/Fold index links open ticker pages with the matching verdict", async ({ page }) => {
  page.on("pageerror", (error) => {
    throw new Error(`Unhandled client exception: ${error.message}`);
  });

  await page.goto("/dashboard/holdfold");
  await expect(page.getByRole("heading", { name: "Hold / Fold" })).toBeVisible();

  const rows = page.locator(".hf-row");
  await expect(rows.first(), "the Hold/Fold index needs at least one current verdict to verify its links").toBeVisible();
  const linkCount = Math.min(await rows.count(), 4);

  for (let index = 0; index < linkCount; index += 1) {
    if (index > 0) await page.goto("/dashboard/holdfold");

    const row = rows.nth(index);
    const ticker = (await row.locator(".hf-row-ticker").innerText()).trim();
    const verdict = (await row.locator(".hf-row-verdict").innerText()).trim();
    expect(ticker, `row ${index + 1} must expose its ticker`).toMatch(/^[A-Z][A-Z0-9.-]*$/);
    expect(["HOLD EM", "FOLD EM", "NEUTRAL"]).toContain(verdict);

    await row.click();
    const detailLink = page.getByRole("link", { name: /View full ticker page/ });
    await expect(detailLink).toBeVisible();
    await detailLink.click();

    const expectedPath = `/dashboard/holdfold/${encodeURIComponent(ticker)}`;
    await expect(page).toHaveURL((url) => url.pathname === expectedPath);
    await expect(page.locator(".hf-detail-ticker")).toHaveText(ticker);
    await expect(page.locator(".hf-verdict-badge")).toHaveText(verdict);
  }
});
