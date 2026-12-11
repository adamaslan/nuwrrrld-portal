import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = (path: string) => readFileSync(resolve(__dirname, `../../${path}`), 'utf8');

// Isolated layout fixture. Deliberately assert child bounds because app-wide
// overflow-x:hidden can hide a clipped grid from scrollWidth checks.
for (const width of [320, 390, 1280]) {
  test(`Portfolio keeps the Add button and panel borders visible at ${width}px`, async ({ page }) => {
    await page.route('**/*', request => request.abort());
    await page.setViewportSize({ width, height: 850 });
    await page.setContent(`<style>${css('app/globals.css')}${css('app/dashboard/portfolio/portfolio.css')}${css('app/moma-app.css')}</style>
      <main class="port-page"><h1>Portfolio Intelligence</h1><div class="port-body">
        <section class="port-panel"><p class="port-panel-title">Watchlist</p>
          <div class="port-watch-add"><input class="port-watch-input" placeholder="Add ticker (e.g. AAPL)"><button class="port-watch-btn">+ Add</button></div>
          <input class="port-watch-input" style="width:100%" placeholder="Filter 102 tickers…">
          <div class="port-watch-item"><span class="port-watch-ticker">SAMPLE</span><span class="port-watch-date">added 12/10/2026</span><button class="port-watch-remove">✕</button></div>
        </section>
        <section class="port-panel"><p class="port-panel-title">Portfolio Health Score</p><div class="port-health-result">
          <dl class="port-evidence"><div><dt>High volatility signal</dt><dd>1 of 3 measured names</dd></div></dl></div></section>
        <section class="port-panel"><p class="port-panel-title">Optimizer Suggestions</p></section>
        <section class="port-panel"><p class="port-panel-title">Portfolio Health Check · AI</p></section>
        <section class="port-panel" style="grid-column:1 / -1"><p class="port-panel-title">Sector Rotation · Today</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div><div class="port-sector-list"><button class="port-sector-row"><div style="flex:1;text-align:left"><div style="display:flex;justify-content:space-between"><span class="port-sector-name">International Cybersecurity and Infrastructure</span><span class="port-sector-change">+1.18%</span></div></div></button></div></div>
            <div><div class="port-sector-list"><button class="port-sector-row"><div style="flex:1;text-align:left"><div style="display:flex;justify-content:space-between"><span class="port-sector-name">Long Duration Treasuries and Municipal Bonds</span><span class="port-sector-change">-1.23%</span></div></div></button></div></div>
          </div></section>
      </div></main>`);
    const geometry = await page.locator('.port-body').evaluate(grid => {
      const body = grid.getBoundingClientRect();
      return Array.from(grid.querySelectorAll('.port-panel, .port-watch-add > *, .port-evidence, .port-sector-row'), element => {
        const box = element.getBoundingClientRect();
        const panel = element.closest('.port-panel')!.getBoundingClientRect();
        return { label: element.className, left: box.left, right: box.right, min: Math.max(body.left, panel.left), max: Math.min(body.right, panel.right) };
      });
    });
    for (const box of geometry) {
      expect(box.left, `${box.label} left edge`).toBeGreaterThanOrEqual(box.min - 1);
      expect(box.right, `${box.label} right edge`).toBeLessThanOrEqual(box.max + 1);
    }
    expect(geometry.filter(box => box.label === 'port-panel')).toHaveLength(5);
    expect(geometry.some(box => box.label === 'port-watch-btn')).toBe(true);
  });
}
