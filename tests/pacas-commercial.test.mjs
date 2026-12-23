import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PACAS_ID,PACAS_START,composeCommercial,validatePacasCommercial,mergeCommercialCatalogs } from "../lib/pacas-commercial.mjs";
import { commercialMetrics,commercialProjection,commercialGoalMetrics,commercialGoalDisplayMetrics,percent,commercialCutoffDate,hasIncompleteReportedSales,validateCommercialV3 } from "../lib/larousse-commercial.mjs";
import { coverageContext,mergeCoverageCatalogs } from "../lib/larousse-coverage.mjs";
import { branchDailyMetrics,withDailyCoverage } from "../lib/larousse-branch-series.mjs";
import { dailyCommercialMetrics } from "../lib/larousse-daily.mjs";
import { comparisonWindows,periodComparison } from "../lib/larousse-comparison.mjs";
import { salesParticipation } from "../lib/larousse-visualizations.mjs";
import { reviewCutCounts } from "../lib/larousse-review.mjs";

const branchId="finance";
const ops=date=>({branch_id:branchId,date,source_kind:"OPS",historical:false,state:"APPROVED",net_sales:"100.00",tickets:"2",pieces:"4",footfall:"10"});
function finance(month="2026-12",last=22,at="2026-12-23T12:00:00Z"){
  return {schema:"finance-bi-commercial-v3",month,queried_at:at,branches:[{id:branchId,name:"La Rousse",coverage_status:"KNOWN",required_from:null}],
    rows:Array.from({length:last},(_,i)=>ops(month+"-"+String(i+1).padStart(2,"0"))),targets:[{branch_id:branchId,amount:"3100.00"}]};
}
const source=(rows=[],target=null,month="2026-12")=>validatePacasCommercial({schema:"pacas-commercial-capture-v1",month,rows,target},month);
const capture=(date="2026-12-23",net_sales="0.29")=>({date,net_sales,brands:4});
function metrics(data){
  const context=coverageContext(data.branches,data.month,data.queried_at);
  const m=commercialMetrics(data.rows,data.targets), forecast=commercialProjection(data.rows,data.targets,data.month,commercialCutoffDate(data.rows,data.month,context),context);
  return {m,forecast,goal:commercialGoalMetrics(data.rows,data.targets,context),incomplete:hasIncompleteReportedSales(data.rows,data.targets,context,m,forecast),context};
}
test("old months identical, Finance selected unaffected, no artificial UUID or cut status",()=>{
  const old=finance("2026-11",30);assert.equal(composeCommercial(old,null),old);
  const f=finance(),pac=source([capture()],"100.00");
  assert.equal(composeCommercial(f,pac,branchId),f);
  const c=composeCommercial(f,pac);assert.equal(c.branches.length,2);assert.equal(c.targets.length,2);
  const row=c.rows.at(-1);assert.equal(row.branch_id,PACAS_ID);assert.equal(row.source_kind,"PACAS_CAPTURE");
  assert.ok(!("cut_id" in row)&&!("state" in row)&&!("revision_id" in row));
  assert.equal(row.footfall,null);
});
test("first day open, no capture and absent meta does not fabricate zero or warning",()=>{
  const data=composeCommercial(finance(),source());
  const {m,forecast,goal,incomplete}=metrics(data);
  assert.equal(m.sales.knownNet,220000n);assert.equal(m.target,null);assert.equal(m.targetKnown,1);
  assert.equal(incomplete,false);assert.equal(forecast.knownMissingPairs,0);assert.equal(forecast.projectedNet,310000n);
  assert.equal(goal.target,null);
  const only=metrics(composeCommercial(finance(),source(),PACAS_ID));
  assert.equal(only.m.sales.known,0);assert.equal(only.m.tickets.value,null);assert.equal(only.m.footfall.value,null);
  assert.equal(only.forecast.projectedNet,null);
});
test("after first close exactly one capture obligation; missing blocks projection and advance",()=>{
  const f=finance("2026-12",23,"2026-12-24T06:00:00Z");
  const {m,forecast,goal,incomplete}=metrics(composeCommercial(f,source([],"0.00")));
  assert.equal(m.target,310000n);assert.equal(forecast.knownMissingPairs,1);assert.equal(forecast.projectedNet,null);
  assert.equal(goal.fullNet,null);assert.equal(incomplete,true);
});
test("first closed capture correctly sums cents only and preserves finance ticket cohort",()=>{
  const f=finance("2026-12",23,"2026-12-24T06:00:00Z");
  const {m,forecast,goal,incomplete}=metrics(composeCommercial(f,source([capture()],"100.00")));
  assert.equal(m.sales.net,230029n);assert.equal(m.footfall.value,230n);assert.equal(m.tickets.value,46n);
  assert.equal(m.pieces.value,92n);assert.equal(m.average,5000n);assert.equal(m.conversion,2000n);
  assert.equal(m.piecesPerTicket,200n);assert.equal(m.confirmed.net,230000n);
  assert.equal(m.target,320000n);assert.equal(goal.fullNet,230029n);
  assert.equal(forecast.projectedNet,310261n);assert.equal(forecast.knownMissingPairs,0);assert.equal(incomplete,false);
  assert.equal(reviewCutCounts(m.commercial).total,23);
});
test("zero sales and target are explicit; missing source never erases Finance",()=>{
  const f=finance("2026-12",23,"2026-12-24T06:00:00Z");
  const zero=metrics(composeCommercial(f,source([capture(PACAS_START,"0.00","0")],"0.00"),PACAS_ID));
  assert.equal(zero.m.sales.net,0n);assert.equal(zero.m.footfall.value,null);assert.equal(zero.m.target,0n);
  assert.equal(zero.m.tickets.value,null);assert.equal(zero.m.average,null);assert.equal(zero.m.conversion,null);
  assert.equal(zero.forecast.projectedNet,0n);assert.equal(zero.goal.remaining,null);
  const bad=metrics(composeCommercial(f,null));
  assert.equal(bad.m.sales.knownNet,230000n);assert.equal(bad.m.tickets.value,46n);
  assert.equal(bad.forecast.projectedNet,null);assert.deepEqual(bad.forecast.unknownIds,[PACAS_ID]);
  assert.equal(bad.m.target,null); assert.equal(bad.incomplete,true);
});
test("internal source contract rejects malformed/missing/pre-vigencia/duplicate rows",()=>{
  for(const rows of [[capture("2026-12-22")],[capture(),capture()],[{...capture(),brands:3}],[{...capture(),net_sales:null}]])assert.throws(()=>source(rows));
  assert.throws(()=>source([],"12.123"));
  assert.throws(()=>validateCommercialV3({schema:"pacas-commercial-capture-v1"},"2026-12"));
});
test("series and participation reflect Pacas, ratios exclude noncomparable source",()=>{
  const f=finance("2026-12",23,"2026-12-24T06:00:00Z"),data=composeCommercial(f,source([capture()],"100.00"));
  const dates=[PACAS_START],ids=[branchId,PACAS_ID];
  const combined=withDailyCoverage(branchDailyMetrics(data.rows,dates,ids,"consolidated"),data.rows,metrics(data).context)[0].days[0];
  assert.equal(combined.net,10029n);assert.equal(combined.footfall,10n);
  assert.equal(combined.tickets,2n);assert.equal(combined.conversion,2000n);assert.equal(combined.coverage.tickets.expected,1);
  const individual=branchDailyMetrics(data.rows,dates,[PACAS_ID],"consolidated")[0].days[0];
  assert.equal(individual.tickets,null);assert.equal(individual.conversion,null);
  const daily=dailyCommercialMetrics(data.rows,dates)[0];assert.equal(daily.net,10029n);assert.equal(daily.conversion,2000n);
  const shares=salesParticipation(data.rows,data.branches,ids);assert.equal(shares.total,230029n);
});
test("comparison across vigencia refuses false variation while finance activity remains comparable",()=>{
  const f=finance("2026-12",24,"2026-12-25T06:00:00Z");
  const curr=composeCommercial(f,source([capture(),capture("2026-12-24")],"100.00"));
  const prev=finance("2026-11",30),catalog=mergeCommercialCatalogs([curr.branches,prev.branches],mergeCoverageCatalogs);
  assert.equal(catalog.find(b=>b.id===PACAS_ID).required_from,PACAS_START);
  const windows=comparisonWindows("2026-12","2026-12-24","month");
  const comp=periodComparison([...curr.rows,...prev.rows],windows,[branchId,PACAS_ID],coverageContext(catalog,"2026-12",f.queried_at));
  assert.equal(comp.metrics.find(m=>m.key==="net").change,null);
  const tickets=comp.metrics.find(m=>m.key==="tickets");assert.equal(tickets.currentValue,48n);assert.equal(tickets.previousValue,48n);assert.equal(tickets.change,0n);
  assert.equal(tickets.financeOnly,true);
});
test("separate authenticated source and canonical Finance API preserved",()=>{
  const route=readFileSync(new URL("../app/api/pacas/commercial/route.js",import.meta.url),"utf8");
  assert.match(route,/PACAS_DATABASE_URL/);assert.match(route,/verifySessionToken/);assert.match(route,/sum\(b.sales\)/);
  assert.doesNotMatch(route,/DATABASE_URL[^\n]*\|\||office_id|bsale/);
  assert.match(route,/count\(b.brand\)::int/);
  assert.doesNotMatch(route,/visits|footfall/);
});
test("first open date can report actual sales but is never used in closed-day projection",()=>{
  const f=finance("2026-12",23,"2026-12-23T12:00:00Z");
  const data=composeCommercial(f,source([capture()],"100.00"));
  const {m,forecast,incomplete}=metrics(data);
  assert.equal(m.sales.knownNet,230029n);
  assert.equal(forecast.projectionThrough,"2026-12-22");
  assert.equal(forecast.projectedNet,310000n);assert.equal(forecast.knownMissingPairs,0);assert.equal(incomplete,false);
});
test("all metrics still equal source-specific original Finance calculation when scope excludes Pacas",()=>{
  const f=finance("2026-12",23,"2026-12-24T06:00:00Z");
  const baseline=metrics(f);
  const actual=metrics(composeCommercial(f,source([capture()],"100.00"),branchId));
  assert.deepEqual(actual,baseline);
});

test("F01: six store KPIs and daily coverage invariant under Pacas capture, absence and outage",()=>{
  const f=finance("2026-12",23,"2026-12-24T06:00:00Z");
  const base=metrics(f), dates=[PACAS_START], original=branchDailyMetrics(f.rows,dates,[branchId],"consolidated");
  const prev=finance("2026-11",30), windows=comparisonWindows("2026-12",PACAS_START,"month");
  const baseComp=periodComparison([...f.rows,...prev.rows],windows,[branchId],base.context);
  for(const pacas of [source([{...capture(PACAS_START,"999.99"),footfall:"999999"}],"500.00"),source([],null),null]){
    const data=composeCommercial(f,pacas),actual=metrics(data);
    for(const k of ["tickets","pieces","footfall","average","conversion","piecesPerTicket"])
      assert.deepEqual(actual.m[k],base.m[k],k);
    const ids=[branchId,PACAS_ID], raw=branchDailyMetrics(data.rows,dates,ids,"consolidated");
    const covered=withDailyCoverage(raw,data.rows,actual.context)[0].days[0];
    const expected=withDailyCoverage(original,f.rows,base.context)[0].days[0];
    assert.deepEqual(covered.activityCuts,expected.cuts);
    for(const k of ["tickets","pieces","footfall","conversion","piecesPerTicket"]){
      assert.equal(covered[k],expected[k],k);
      assert.deepEqual(covered.coverage[k],expected.coverage[k],k);
    }
    const daily=dailyCommercialMetrics(data.rows,dates)[0], expectedDaily=dailyCommercialMetrics(f.rows,dates)[0];
    for(const k of ["tickets","pieces","footfall","conversion","piecesPerTicket"])assert.equal(daily[k],expectedDaily[k],k);
    const comp=periodComparison([...data.rows,...prev.rows],windows,ids,actual.context);
    for(const metric of baseComp.metrics.filter(m=>m.key!=="net"))
      assert.deepEqual(comp.metrics.find(m=>m.key===metric.key),{...metric,financeOnly:true});
    if(pacas?.rows.length){
      assert.notEqual(actual.m.sales.net,base.m.sales.net);
      assert.notEqual(actual.m.target,base.m.target);
      assert.notEqual(actual.goal.fullNet,base.goal.fullNet);
      assert.notEqual(actual.forecast.projectedNet,base.forecast.projectedNet);
    }
    const own=composeCommercial(f,pacas,PACAS_ID),ownMetrics=metrics(own).m;
    for(const k of ["tickets","pieces","footfall"])assert.equal(ownMetrics[k].value,null);
    for(const k of ["average","conversion","piecesPerTicket"])assert.equal(ownMetrics[k],null);
    const ownDaily=branchDailyMetrics(own.rows,dates,[PACAS_ID],"consolidated")[0].days[0];
    for(const k of ["tickets","pieces","footfall","conversion","piecesPerTicket"])assert.equal(ownDaily[k],null);
  }
});

test("F03: global progress with any missing or zero meta matches the same positive-target cohort",()=>{
  const f=finance("2026-12",22,"2026-12-23T12:00:00Z");
  const extraId="another";
  f.branches.push({id:extraId,name:"Other",coverage_status:"KNOWN",required_from:null});
  f.rows.push(...f.rows.map(r=>({...r,branch_id:extraId,net_sales:"900.00"})));
  f.targets.push({branch_id:extraId,amount:null});
  const display=data=>commercialGoalDisplayMetrics(data.rows,data.targets,metrics(data).context);
  const baseline=finance();
  const expected=metrics(baseline).goal;
  assert.deepEqual(expected,{fullNet:220000n,target:310000n,remaining:90000n});
  const absent=display(f);
  assert.deepEqual(absent,{...expected,provisional:true,included:1,total:2,pacasExcluded:false});
  assert.equal(percent(absent.fullNet,absent.target),"70.97%");
  assert.equal(metrics(f).m.sales.knownNet,2200000n);
  for(const missingMeta of [null,"0.00","invalid"]){
    const changed={...f,targets:[f.targets[0],{branch_id:extraId,amount:missingMeta}],
      rows:f.rows.map(r=>r.branch_id===extraId?{...r,net_sales:"999999.99"}:r)};
    assert.deepEqual(display(changed),absent);
    const individual=commercialGoalDisplayMetrics(
      changed.rows.filter(r=>r.branch_id===extraId),[changed.targets[1]],metrics(changed).context,extraId);
    assert.equal(percent(individual.fullNet,individual.target),"No disponible");
  }
  const complete={...f,targets:[f.targets[0],{branch_id:extraId,amount:"10000.00"}]};
  assert.deepEqual(display(complete),metrics(complete).goal);
  const allAbsent={...f,targets:f.targets.map(t=>({...t,amount:null}))};
  assert.equal(display(allAbsent).remaining,null);
  assert.equal(display(allAbsent).metaCount,0);
  // A positive-target branch with missing or invalid sales cannot be silently removed.
  for(const rows of [f.rows.filter(r=>r.branch_id!==branchId),
    f.rows.map(r=>r.branch_id===branchId?{...r,net_sales:null}:r)]){
    const broken={...f,rows};
    assert.equal(display(broken).remaining,null);
    assert.equal(display(broken).provisional,undefined);
    assert.equal(display(broken).metaCount,1);
  }
  const historical=finance("2026-11",30);
  historical.branches.push(f.branches[1]);historical.targets.push(f.targets[1]);
  historical.rows.push({...ops("2026-11-01"),branch_id:extraId});
  assert.deepEqual(display(historical),{...metrics(finance("2026-11",30)).goal,
    provisional:true,included:1,total:2,pacasExcluded:false});
});

test("F03: preserve Pacas activation and explicit unavailable-source fallback in the positive-meta cohort",()=>{
  const f=finance("2026-12",22,"2026-12-23T12:00:00Z");
  f.rows[0].net_sales="110752.50";
  f.targets[0].amount="200000.00";
  const display=data=>commercialGoalDisplayMetrics(data.rows,data.targets,metrics(data).context);
  const expected=metrics(f).goal;
  assert.equal(expected.fullNet,11285250n);
  assert.equal(expected.remaining,8714750n);
  assert.equal(percent(expected.fullNet,expected.target),"56.43%");
  for(const pacas of [source(),source([capture(PACAS_START,"999.99")]),source([capture()],"0.00"),null]){
    const data=composeCommercial(f,pacas);
    assert.deepEqual(display(data),{...expected,provisional:true,included:1,total:2,pacasExcluded:false});
    assert.equal(percent(display(data).fullNet,display(data).target),"56.43%");
    const individual=composeCommercial(f,pacas,PACAS_ID);
    assert.deepEqual(commercialGoalDisplayMetrics(individual.rows,individual.targets,metrics(individual).context,PACAS_ID),metrics(individual).goal);
  }
  const knownMeta=composeCommercial(f,source([],"1000.00"));
  assert.deepEqual(display(knownMeta),metrics(knownMeta).goal);
  const knownCapture=composeCommercial(f,source([capture(PACAS_START,"999.99")],"1000.00"));
  assert.deepEqual(display(knownCapture),metrics(knownCapture).goal);
  const closed={...f,queried_at:"2026-12-24T06:00:00Z",rows:[...f.rows,ops(PACAS_START)]};
  const missing=composeCommercial(closed,source([],"1000.00"));
  assert.deepEqual(display(missing),{...metrics(closed).goal,provisional:true,included:1,total:2,pacasExcluded:true});
  const closedComplete=composeCommercial(closed,source([capture()],"1000.00"));
  assert.deepEqual(display(closedComplete),metrics(closedComplete).goal);
  // Positive-target Pacas may be the only valid denominator if Finance's meta is absent.
  const pacasOnly=composeCommercial({...closed,targets:[{branch_id:branchId,amount:null}]},source([capture()],"1000.00"));
  assert.deepEqual(display(pacasOnly),{fullNet:29n,target:100000n,remaining:99971n,provisional:true,included:1,total:2,pacasExcluded:false});
  const allMissing=composeCommercial({...f,targets:[{branch_id:branchId,amount:null}]},source());
  assert.equal(display(allMissing).remaining,null);
  assert.equal(display(allMissing).metaCount,0);
  const badFinance=composeCommercial({...closed,rows:[]},source([],"1000.00"));
  assert.equal(display(badFinance).remaining,null);
  assert.equal(display(badFinance).provisional,undefined);
});
