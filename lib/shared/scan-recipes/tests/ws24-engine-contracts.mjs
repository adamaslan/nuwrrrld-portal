// WS24 engine contract checks (todo items 22–24, 31–32). Offline, invented
// fixtures only. Run: node lib/shared/scan-recipes/tests/ws24-engine-contracts.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import catalog from '../catalog.mjs';
import {computeRecipeEvidence} from '../ai-boundary.mjs';
import {makeCompleteFixture} from '../fixtures.mjs';
import {runPullbackMethod, SUPPORTED_METHODS} from '../pullback-engine.mjs';
import {checkExplanation} from '../explanation-check.mjs';

// --- item 22: 1,000 = 20 metrics × 5 horizons × 5 views × 2 scopes, each once
const metrics = new Set(catalog.map(r => r.metric));
const horizons = new Set(catalog.map(r => r.horizon));
const views = new Set(catalog.map(r => r.view));
const scopes = new Set(catalog.map(r => r.scope));
assert.equal(metrics.size, 20, 'metrics');
assert.equal(horizons.size, 5, 'horizons');
assert.equal(views.size, 5, 'views');
assert.equal(scopes.size, 2, 'scopes');
assert.equal(catalog.length, 20 * 5 * 5 * 2, 'catalog length');
assert.equal(new Set(catalog.map(r => [r.metric, r.horizon, r.view, r.scope].join('|'))).size, 1000, 'each combination once');
assert.equal(new Set(catalog.map(r => r.id)).size, 1000, 'unique ids');

// --- item 23: every pullback method fails loudly on missing input (explicit status, no components)
const methods = JSON.parse(readFileSync(new URL('../pullback-methods.json', import.meta.url)));
let loud = 0;
for (const m of methods) {
  const r = runPullbackMethod(m, {});
  assert.notEqual(r.status, 'available', `method ${m.number} must not be available with no input`);
  assert.equal(r.components, null, `method ${m.number} must not return components with no input`);
  assert.ok(typeof r.reason === 'string' && r.reason.length > 0, `method ${m.number} needs a reason`);
  loud++;
}
assert.equal(loud, 100, 'all 100 checked');

// --- item 24: every pullback method has a runner wired into both production consumers
const supported = new Set(SUPPORTED_METHODS);
const consumerSources = ['../cli.mjs', '../RecipeWorkbench.tsx'].map(p => readFileSync(new URL(p, import.meta.url), 'utf8'));
for (const src of consumerSources) assert.match(src, /runPullbackMethod/, 'consumer imports runner');
assert.equal(methods.filter(m => supported.has(m.number)).length, 100, 'all 100 pullback methods dispatched');

// --- items 31–32: explanation output check
const input = makeCompleteFixture();
input.symbol = 'INVENTED';
const selection = {recipe_id: catalog[0].id};
const evidence = computeRecipeEvidence(catalog, selection, input);
assert.equal(evidence.result.status, 'available', 'fixture must yield available evidence');

const firstComponent = (function pick(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object') for (const x of Object.values(v)) { const n = pick(x); if (n !== undefined) return n; }
  return undefined;
})(evidence.result.components);
assert.notEqual(firstComponent, undefined, 'fixture needs a numeric component');

const clean = `The computed value is ${firstComponent.toFixed(2)} over ${catalog[0].horizon} sessions. This is E0 research on invented data.`;
assert.deepEqual(checkExplanation(clean, evidence), {ok: true, violations: []}, 'clean explanation passes');

const invented = 'The value is 987.65 over the window.';
const r1 = checkExplanation(invented, evidence);
assert.equal(r1.ok, false);
assert.ok(r1.violations.some(v => v.includes('987.65')), 'invented number is named');

const advice = `${clean} This setup will rise, so buy now.`;
const r2 = checkExplanation(advice, evidence);
assert.equal(r2.ok, false);
assert.ok(r2.violations.some(v => v.startsWith('forbidden claim')), 'forbidden claim rejected');

assert.equal(checkExplanation('   ', evidence).ok, false, 'empty rejected');
assert.equal(checkExplanation(clean, {recipe: catalog[0], result: {status: 'missing_input'}}).ok, false, 'no explanation of missing evidence');

console.log(JSON.stringify({
  catalog: catalog.length, pullback_methods_checked: loud, pullback_dispatched: 100,
  explanation_checker: 'pass', evidence: 'E0 invented fixture only', provider_calls: 0,
}, null, 2));
