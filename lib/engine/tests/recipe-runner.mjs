import assert from 'node:assert/strict';
import {adaptRecipeRows,runRecipeBatch} from '../recipe-runner.mjs';
import catalog from '../../shared/scan-recipes/catalog.mjs';
const calendar=[];for(let d=new Date('2024-01-01T00:00:00Z');calendar.length<420;d.setUTCDate(d.getUTCDate()+1)) if(![0,6].includes(d.getUTCDay()))calendar.push(d.toISOString().slice(0,10));
const rows=calendar.map((date,i)=>({date,symbol:'SYNTHETIC',open:100+i,high:102+i,low:99+i,close:101+i,volume:1000,source:'SYNTHETIC ONLY',feed:'fixture',adjustment:'invented split-free',currency:'USD'}));
const snapshot={cutoff:calendar.at(-1),calendar,calendar_source:'SYNTHETIC weekday calendar, NOT exchange data',source:'SYNTHETIC ONLY',feed:'fixture',adjustment:'invented split-free',currency:'USD',rows,scope:'stock',symbol:'SYNTHETIC'};
const recipe=catalog.find(r=>r.scope==='stock'&&r.metric==='return'&&r.view==='level'&&r.horizon===5);
let checks=0;const ok=(v,label)=>{assert(v,label);checks++;};
const reject=(s,label)=>{assert.throws(()=>adaptRecipeRows(s),undefined,label);checks++;};
const original=JSON.stringify(snapshot);
const base=runRecipeBatch({recipe_ids:[recipe.id],snapshot});
ok(base.status==='available','dated adapter to real kernel');
ok(Math.abs(base.results[0].components.value-100*(520/515-1))<1e-10,'independent return arithmetic');
ok(base.evidence_level==='E0'&&!base.live_market_verified&&base.provenance.declared_not_certified,'no evidence promotion');
ok(JSON.stringify(snapshot)===original,'does not mutate input');
const future={date:'2030-01-01',symbol:'malformed future',close:NaN};
ok(JSON.stringify(runRecipeBatch({recipe_ids:[recipe.id],snapshot:{...snapshot,rows:[...rows,future]}}))===JSON.stringify(base),'future append invariant');
reject({...snapshot,calendar_source:''},'calendar source required');
reject({...snapshot,symbol:'__proto__',rows:rows.map(r=>({...r,symbol:'__proto__'}))},'reserved symbol rejected');
reject({...snapshot,rows:rows.slice(1)},'missing expected session');
reject({...snapshot,rows:[...rows,rows[0]]},'duplicate session');
reject({...snapshot,rows:rows.slice(0,-1)},'stale at cutoff');
reject({...snapshot,rows:rows.map((r,i)=>i? r : {...r,source:'other'})},'mixed source');
reject({...snapshot,rows:rows.map((r,i)=>i? r : {...r,adjustment:'other'})},'mixed adjustment');
reject({...snapshot,rows:rows.map((r,i)=>i? r : {...r,currency:undefined})},'missing currency');
reject({...snapshot,rows:rows.map((r,i)=>i? r : {...r,close:Infinity})},'nonfinite OHLC');
reject({...snapshot,calendar:[...calendar].reverse()},'unsorted independent calendar');
reject({...snapshot,cutoff:'2024-02-30'},'invalid cutoff');
reject({...snapshot,scope:'market'},'market missing history');
for(const recipe_ids of [[],['unknown'],Array(21).fill(recipe.id),[recipe.id,recipe.id]]) {assert.throws(()=>runRecipeBatch({recipe_ids,snapshot}));checks++;}
assert.throws(()=>runRecipeBatch({recipe_ids:new Array(1),snapshot}),undefined,'sparse recipe IDs rejected');checks++;
const marketRecipe=catalog.find(r=>r.scope==='market'&&r.metric==='return'&&r.view==='level'&&r.horizon===5);
assert.throws(()=>runRecipeBatch({recipe_ids:[marketRecipe.id],snapshot}));checks++;
const market={...snapshot,scope:'market',memberships:Object.fromEntries(calendar.map(d=>[d,['SYNTHETIC']]))};
ok(runRecipeBatch({recipe_ids:[marketRecipe.id],snapshot:market}).status==='available','explicit market history');
reject({...market,memberships:{...market.memberships,[calendar[7]]:['MISSING']}},'missing constituent');
reject({...market,memberships:{...market.memberships,[calendar[7]]:['SYNTHETIC','SYNTHETIC']}},'duplicate membership');
reject({...market,memberships:{...market.memberships,[calendar[7]]:new Array(1)}},'sparse membership rejected');
// Underwater-age recipes whose threshold cannot be reached inside the declared peak window are refused
// by the engine's research-condition guard (mirrors signals-app PR #54). Those, and only those, may be unavailable.
const unreachable=r=>r.metric==='underwater_age'&&['threshold','persistence'].includes(r.view)&&r.stress_side==='above'&&r.threshold>=r.horizon-1;
const expectedRefused=new Set(catalog.filter(unreachable).map(r=>r.id));
const refusedIds=new Set();
let count=0;for(const scope of ['stock','market']) {const s=scope==='stock'?snapshot:market;const picks=catalog.filter(r=>r.scope===scope);for(let i=0;i<picks.length;i+=20) {const batchIds=picks.slice(i,i+20).map(r=>r.id);const result=runRecipeBatch({recipe_ids:batchIds,snapshot:s});for(const x of result.results){if(x.status==='available')continue;const id=x.id??batchIds[result.results.indexOf(x)];ok(x.reason?.includes('unreachable in the declared peak window'),'refused for research condition: '+id);refusedIds.add(id);}count+=result.results.length;}}
ok(count===1000,'all catalog IDs exercised');
ok(refusedIds.size===expectedRefused.size&&[...refusedIds].every(id=>expectedRefused.has(id)),'only unreachable underwater recipes are refused');
const short={...snapshot,calendar:calendar.slice(-3),rows:rows.slice(-3)};
ok(runRecipeBatch({recipe_ids:[recipe.id],snapshot:short}).status==='missing','insufficient warmup is not success');
console.log(JSON.stringify({checks,recipes:count,evidence:'E0 SYNTHETIC ONLY',network_calls:0,database_writes:0}));
