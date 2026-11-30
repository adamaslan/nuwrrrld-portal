// Read-only bridge from provenance-bearing dated rows to the shared scan kernel.
// No DB/provider imports, writes, clocks, LLMs, or scheduling side effects.
import catalog from '../shared/scan-recipes/catalog.mjs';
import {runRecipe, validateFrame} from '../shared/scan-recipes/engine.mjs';
const byId = new Map(catalog.map(r => [r.id, r]));
const MAX_ROWS = 50000;
export const MAX_RECIPE_BATCH = 20;
const text = x => typeof x === 'string' && x.trim().length > 0 && x.length <= 200;
const date = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x+'T00:00:00Z')) && new Date(x+'T00:00:00Z').toISOString().slice(0,10) === x;
function requireThat(ok, why) { if (!ok) throw Error(why); }
/** Row metadata is required, never reconstructed from environment/default feed.
 * calendar must come from an independent session source, not observed bar dates.
 * Memberships must be supplied point-in-time by the caller for market recipes.
 * Declared provenance is retained, not certified by this bridge.
 */
export function adaptRecipeRows(snapshot) {
  requireThat(snapshot && typeof snapshot === 'object', 'snapshot required');
  const {cutoff, calendar, calendar_source, source, feed, adjustment, currency, rows, scope, symbol, memberships} = snapshot;
  requireThat(date(cutoff), 'valid explicit cutoff required');
  requireThat([calendar_source,source,feed,adjustment,currency].every(text), 'explicit calendar source and row provenance required');
  requireThat(['stock','market'].includes(scope), 'explicit stock or market scope required');
  requireThat(Array.isArray(calendar) && calendar.length >= 2 && calendar.length <= 2000 && calendar.every(date) && calendar.every((d,i) => i === 0 || d > calendar[i-1]) && calendar.at(-1) === cutoff, 'independent increasing session calendar must end at cutoff');
  requireThat(Array.isArray(rows) && rows.length > 0 && rows.length <= MAX_ROWS, 'bounded dated rows required');
  requireThat(scope !== 'stock' || text(symbol), 'stock symbol required');
  if (scope === 'market') {
    requireThat(memberships && typeof memberships === 'object' && !Array.isArray(memberships), 'point-in-time memberships required');
    for (const d of calendar) requireThat(Array.isArray(memberships[d]) && memberships[d].length > 0 && Array.from(memberships[d]).every(text) && new Set(memberships[d]).size === memberships[d].length, 'unique nonempty point-in-time membership required: '+d);
  }
  const panel = Object.create(null);
  for (const row of rows) {
    requireThat(row && date(row.date), 'invalid row date');
    // Ignore future rows BEFORE reading values or metadata. Prefix must be invariant.
    if (row.date > cutoff || row.date < calendar[0]) continue;
    requireThat(text(row.symbol) && !['__proto__','constructor','prototype'].includes(row.symbol), 'safe row symbol required');
    requireThat(row.source === source && row.feed === feed && row.adjustment === adjustment && row.currency === currency, 'mixed or missing row provenance');
    requireThat(scope !== 'stock' || row.symbol === symbol, 'unexpected stock symbol');
    (panel[row.symbol] ??= []).push({date:row.date,open:row.open,high:row.high,low:row.low,close:row.close,volume:row.volume});
  }
  requireThat(Object.keys(panel).length > 0, 'no rows at cutoff');
  // Validates independent calendar alignment, OHLCV coherence, duplicates and gaps.
  for (const bars of Object.values(panel)) validateFrame(bars, calendar);
  if (scope === 'market') for (const d of calendar) for (const s of memberships[d]) requireThat(Object.hasOwn(panel,s), 'missing constituent '+s);
  const input = {cutoff,calendar:[...calendar],source,feed,price_basis:adjustment,currency};
  if (scope === 'stock') {input.symbol=symbol; input.bars=panel[symbol];}
  else {input.panel=panel; input.memberships=Object.fromEntries(calendar.map(d=>[d,[...memberships[d]]]));}
  return {input, provenance:{calendar_source,source,feed,adjustment,currency,as_of:cutoff,declared_not_certified:true}};
}
/** Orchestrate up to20 explicit catalog IDs with one validated snapshot.
 * No arbitrary user expressions, arbitrary catalog injection or hidden fanout.
 * Missing individual recipe warmup stays a kernel missing result, not success.
 */
export function runRecipeBatch({recipe_ids, snapshot} = {}) {
  requireThat(Array.isArray(recipe_ids) && recipe_ids.length > 0 && recipe_ids.length <= MAX_RECIPE_BATCH && new Set(recipe_ids).size === recipe_ids.length, '1..20 unique recipe IDs required');
  const selected = Array.from(recipe_ids, id => {const recipe=byId.get(id);requireThat(recipe,'unknown recipe ID');return recipe;});
  requireThat(selected.every(r=>r.scope === snapshot?.scope), 'recipe/snapshot scope mismatch');
  const {input,provenance} = adaptRecipeRows(snapshot);
  const results = selected.map(recipe => runRecipe(recipe,input));
  return {adapter_version:'dated-rows-0.1.0',status:results.every(r=>r.status==='available')?'available':'missing',evidence_level:'E0',live_market_verified:false,provenance,results};
}
