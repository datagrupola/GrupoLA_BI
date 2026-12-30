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

const history=(date,net_sales)=>({date,net_sales,brands:null,origin:"HISTORY"});
const historySource=(rows,target=null,month="2026-12")=>validatePacasCommercial({
  schema:"pacas-commercial-capture-v1",month,rows,target,history_present:true,
},month);
test("December monetary history changes vigencia only when accredited, without zeros or other KPIs",()=>{
  const f=finance("2026-12",24,"2026-12-25T06:00:00Z");
  const without=composeCommercial(f,source());
  assert.equal(without.branches.find(b=>b.id===PACAS_ID).required_from,PACAS_START);
  const withHistory=composeCommercial(f,historySource([history("2026-12-01","10.25"),history("2026-12-23","100.00"),capture("2026-12-24","20.00")]));
  const {m,forecast,goal,context}=metrics(withHistory);
  assert.equal(withHistory.branches.find(b=>b.id===PACAS_ID).required_from,"2026-12-01");
  assert.deepEqual(withHistory.rows.filter(r=>r.branch_id===PACAS_ID).map(r=>r.date),["2026-12-01","2026-12-23","2026-12-24"]);
  assert.equal(m.sales.knownNet,253025n);
  assert.equal(m.target,null);assert.equal(goal.target,null);
  assert.equal(forecast.projectedNet,326824n);assert.equal(forecast.projectionProvisional,true);
  assert.equal(forecast.knownMissingPairs,21);assert.match(forecast.projectionReason,/faltan|incomplet/i);
  const baseline=metrics(f);
  for(const k of ["tickets","pieces","footfall","average","conversion","piecesPerTicket"])assert.deepEqual(m[k],baseline.m[k]);
  const display=commercialGoalDisplayMetrics(withHistory.rows,withHistory.targets,context);
  assert.equal(display.fullNet,baseline.goal.fullNet);assert.equal(display.target,baseline.goal.target);
  assert.equal(display.provisional,true);assert.equal(display.included,1);assert.equal(display.total,2);
  const own=metrics(composeCommercial(f,historySource([history("2026-12-01","10.25")]),PACAS_ID));
  assert.equal(own.m.sales.knownNet,1025n);assert.equal(own.m.footfall.value,null);assert.equal(own.m.tickets.value,null);
  assert.equal(own.forecast.projectedNet,1324n);assert.equal(own.forecast.knownMissingPairs,23);
  assert.equal(own.forecast.projectionProvisional,true);
  assert.deepEqual(metrics(composeCommercial(f,historySource([history("2026-12-01","10.25")]),branchId)),baseline);
  const other=composeCommercial(finance("2027-01",2,"2027-01-03T06:00:00Z"),source([capture("2027-01-01","3.00")],null,"2027-01"));
  assert.equal(other.branches.find(b=>b.id===PACAS_ID).required_from,PACAS_START);
  assert.equal(mergeCommercialCatalogs([other.branches,withHistory.branches],mergeCoverageCatalogs).find(b=>b.id===PACAS_ID).required_from,"2026-12-01");
});
test("December positive meta counts history and capture once, preserving projection when complete",()=>{
  const f=finance("2026-12",24,"2026-12-25T06:00:00Z");
  const complete=Array.from({length:24},(_,i)=>i<23?history("2026-12-"+String(i+1).padStart(2,"0"),"2.00"):capture("2026-12-24","5.00"));
  const data=composeCommercial(f,historySource(complete,"100.00"));
  const {m,goal,forecast}=metrics(data);
  assert.equal(m.sales.net,245100n);assert.equal(goal.fullNet,245100n);assert.equal(goal.target,320000n);
  assert.equal(forecast.knownMissingPairs,0);assert.ok(forecast.projectedNet!==null);assert.notEqual(forecast.projectionProvisional,true);
  const display=commercialGoalDisplayMetrics(data.rows,data.targets,metrics(data).context);
  assert.equal(display.fullNet,245100n);assert.equal(display.target,320000n);
});
test("history provenance and dates fail closed; duplicate/rejected sales cannot enter commercial rows",()=>{
  for(const rows of [[history("2026-11-30","1.00")],[history("2026-12-32","1.00")],
    [history("2026-12-01","-1")],[history("2026-12-01","1.001")],[{...history("2026-12-01","1.00"),brands:4}],
    [history("2026-12-01","1.00"),capture("2026-12-01","2.00")],[{...history("2026-12-01","1.00"),origin:"UNKNOWN"}],[]])
    assert.throws(()=>historySource(rows));
  assert.throws(()=>historySource([history("2027-01-01","1.00")],null,"2027-01"));
  assert.throws(()=>source([history("2026-12-23","1.00")]));
});

const pglitePath=process.env.PACAS_PGLITE_MODULE;
const migrations=process.env.PACAS_HISTORY_MIGRATIONS;
test("actual commercial SQL selects one source, complete normal capture wins, incomplete fallback, no history across months",
  {skip:!pglitePath||!migrations},async()=>{
  const {PGlite}=await import((await import("node:url")).pathToFileURL(pglitePath));
  const {mkdtempSync,rmSync}=await import("node:fs");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const dir=mkdtempSync(join(tmpdir(),"pacas-bi-history-pg-"));
  let db;
  try{
    db=new PGlite(dir);await db.exec("create database pacas_operativo");await db.close();
    db=new PGlite(dir,{database:"pacas_operativo"});
    for(const n of ["001_pacas_operativo.sql","002_pacas_sales_history.sql"])await db.exec(readFileSync(join(migrations,n),"utf8"));
    const route=readFileSync(new URL("../app/api/pacas/commercial/route.js",import.meta.url),"utf8");
    const query=route.match(/const rows=await sql`([\s\S]*?)`;/)[1]
      .replaceAll("${start}","$1").replaceAll("${PACAS_HISTORY_START}","$2").replaceAll("${PACAS_START}","$3");
    assert.doesNotMatch(query,/\$\{/);
    const read=async(month)=>{
      const result=(await db.query(query,[month+"-01","2026-12-01",PACAS_START])).rows[0];
      return {schema:"pacas-commercial-capture-v1",month,...result};
    };
    const brands=["Pacas de León","Pacas de Moroleón","Súrtidora de Moroleón","Pacas y Pallets"];
    const fixture=async(date,amount,n=4)=>{
      await db.query("insert into pacas_operativo.daily(capture_date,visits) values($1,1)",[date]);
      for(const brand of brands.slice(0,n))await db.query("insert into pacas_operativo.brand_daily values($1,$2,1,$3,1,1)",[date,brand,amount]);
    };
    await fixture("2026-12-01","7");await fixture("2026-12-23","1");
    let result=await read("2026-12");
    assert.deepEqual(result.rows,[{date:"2026-12-23",net_sales:"4.00",brands:4,origin:"CAPTURE"}]);
    assert.equal(result.history_present,false);assert.equal(result.target,null);
    await fixture("2026-12-24","9",3);await fixture("2026-12-25","5");
    assert.throws(()=>validatePacasCommercial({...result,rows:[{date:"2026-12-24",net_sales:"27.00",brands:3,origin:"CAPTURE"}]},"2026-12"));
    const rows=[{date:"2026-12-01",net_sales:"100"},{date:"2026-12-02",net_sales:"3.50"},{date:"2026-12-24",net_sales:"12"}];
    await db.query("select pacas_operativo.import_sales_history($1::jsonb,'VALIDATED_ONLY',$2)",[JSON.stringify(rows),"a".repeat(64)]);
    // Effective reader role, no application owner shortcuts.
    await db.exec("set role pacas_bi_reader");
    result=await read("2026-12");
    assert.equal(result.history_present,true);
    assert.deepEqual(result.rows,[{date:"2026-12-01",net_sales:"28.00",brands:4,origin:"CAPTURE"},
      {date:"2026-12-02",net_sales:"3.50",brands:null,origin:"HISTORY"},
      {date:"2026-12-23",net_sales:"4.00",brands:4,origin:"CAPTURE"},
      {date:"2026-12-24",net_sales:"12.00",brands:null,origin:"HISTORY"},
      {date:"2026-12-25",net_sales:"20.00",brands:4,origin:"CAPTURE"}]);
    const validated=validatePacasCommercial(result,"2026-12");
    assert.equal(metrics(composeCommercial(finance("2026-12",25,"2026-12-26T06:00:00Z"),validated,PACAS_ID)).m.sales.net,6750n);
    await db.exec("reset role");await fixture("2027-01-01","6");
    result=await read("2027-01");
    assert.equal(result.history_present,false);
    assert.deepEqual(result.rows,[{date:"2027-01-01",net_sales:"24.00",brands:4,origin:"CAPTURE"}]);
  }finally{
    if(db&&!db.closed)await db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("Pacas gaps use closed natural days, not observed days, for the provisional December projection",()=>{
  const f=finance("2026-12",29,"2026-12-30T18:00:00Z");
  const daily=Array.from({length:21},(_,i)=>history("2026-12-"+String(i+1).padStart(2,"0"),"100.00"));
  const report=rows=>historySource(rows);
  const combined=metrics(composeCommercial(f,report(daily)));
  const own=metrics(composeCommercial(f,report(daily),PACAS_ID));
  assert.equal(combined.forecast.projectionThrough,"2026-12-29");
  assert.equal(combined.forecast.knownMissingPairs,8);
  assert.equal(combined.forecast.countedPairs,50);assert.equal(combined.forecast.expectedPairs,58);
  // $2,100 over 29 natural closed days × 31, plus Finance $3,100.
  assert.equal(own.forecast.projectedNet,224483n);
  assert.equal(own.forecast.observedDaily,10000n);
  assert.equal(combined.forecast.projectedNet,534483n);
  assert.equal(combined.forecast.projectionProvisional,true);
  assert.equal(own.forecast.projectionProvisional,true);
  assert.match(combined.forecast.projectionReason,/Proyección provisional.*faltan registros de Pacas/);
  assert.equal(combined.incomplete,true);
  assert.equal(combined.m.target,null);assert.equal(combined.goal.remaining,null);
  // Today's open sale is not included in this closed-day projection.
  assert.equal(metrics(composeCommercial(f,report([...daily,capture("2026-12-30","9800.00")]))).forecast.projectedNet,534483n);
  const complete=Array.from({length:29},(_,i)=>history("2026-12-"+String(i+1).padStart(2,"0"),"100.00"));
  const normal=metrics(composeCommercial(f,report(complete))).forecast;
  assert.equal(normal.projectedNet,620000n);assert.equal(normal.knownMissingPairs,0);
  assert.notEqual(normal.projectionProvisional,true);assert.equal(normal.projectionReason,null);
  // No other KPI or Finance-only selection changes.
  const baseline=metrics(f);
  for(const k of ["tickets","pieces","footfall","average","conversion","piecesPerTicket"])
    assert.deepEqual(combined.m[k],baseline.m[k]);
  assert.deepEqual(metrics(composeCommercial(f,report(daily),branchId)),baseline);
});

test("provisional exception fails closed for Finance holes/invalid cuts, Pacas unavailable or no comparable closed sales",()=>{
  const f=finance("2026-12",29,"2026-12-30T18:00:00Z");
  const pac=historySource([history("2026-12-01","100")]);
  const blocked=data=>{
    const {forecast}=metrics(data);
    assert.equal(forecast.projectedNet,null);assert.notEqual(forecast.projectionProvisional,true);
  };
  for(const rows of [
    f.rows.slice(1),
    f.rows.map((r,i)=>i===0?{...r,state:"VOID"}:r),
    f.rows.map((r,i)=>i===0?{...r,net_sales:null}:r),
  ])blocked(composeCommercial({...f,rows},pac));
  blocked(composeCommercial(f,null));
  blocked(composeCommercial(f,source()));
  blocked(composeCommercial(f,historySource([history("2026-12-30","100")])));
  blocked(composeCommercial(f,{...pac,rows:pac.rows.map(r=>({...r,net_sales:null}))}));
  const noClosed=finance("2026-12",0,"2026-12-01T12:00:00Z");
  blocked(composeCommercial(noClosed,pac,PACAS_ID));
  // A reported zero is a valid capture (unlike absence).
  const zero=metrics(composeCommercial(f,historySource([history("2026-12-01","0")]),PACAS_ID)).forecast;
  assert.equal(zero.projectedNet,0n);assert.equal(zero.projectionProvisional,true);
});

test("ordinary months retain global natural-day divisor, do not waive Finance coverage, and visibly mark Pacas gaps",()=>{
  const f=finance("2027-01",10,"2027-01-11T06:00:00Z");
  const pac=source([capture("2027-01-01","100"),capture("2027-01-02","200")],null,"2027-01");
  const report=metrics(composeCommercial(f,pac)).forecast;
  assert.equal(report.cutoffDay,10);assert.equal(report.projectedNet,403000n);
  assert.equal(report.knownMissingPairs,8);assert.equal(report.projectionProvisional,true);
  assert.equal(report.projectionThrough,undefined);
  const financeGap={...f,rows:f.rows.slice(1)};
  const blocked=metrics(composeCommercial(financeGap,pac)).forecast;
  assert.equal(blocked.projectedNet,null);assert.notEqual(blocked.projectionProvisional,true);
  // Standalone Finance keeps its existing ordinary-month partial projection and diagnostic.
  const unchanged=metrics(financeGap).forecast;
  assert.equal(unchanged.projectedNet,279000n);assert.equal(unchanged.knownMissingPairs,1);
  assert.deepEqual(metrics(composeCommercial(financeGap,pac,branchId)).forecast,unchanged);
  const openOnly=source([capture("2027-01-11","300")],null,"2027-01");
  const missing=metrics(composeCommercial(f,openOnly,PACAS_ID)).forecast;
  assert.equal(missing.projectedNet,null);assert.notEqual(missing.projectionProvisional,true);
});

test("provisional projection rejects future and invalid selected dates and cutoff, in both calendar regimes",()=>{
  const f=finance("2027-01",10,"2027-01-11T06:00:00Z");
  const pac=source([capture("2027-01-01","100")],null,"2027-01");
  const c=composeCommercial(f,pac), ctx=metrics(c).context;
  const evaluate=(rows=c.rows,cutoff=commercialCutoffDate(rows,c.month,ctx),closed=false)=>
    commercialProjection(rows,c.targets,c.month,cutoff,ctx,closed);
  const expectBlocked=(rows,cutoff,closed)=>{
    const result=evaluate(rows,cutoff,closed);
    assert.equal(result.projectedNet,null);
    assert.notEqual(result.projectionProvisional,true);
    assert.match(result.projectionReason,/Fechas no válidas/);
  };
  assert.equal(evaluate().projectedNet,341000n);
  assert.equal(evaluate().knownMissingPairs,9);
  // Source schema currently admits a future date within the queried month.
  const future=composeCommercial(f,source([capture("2027-01-01","100"),
    capture("2027-01-20","99000")],null,"2027-01"));
  for(const closed of [false,true]){
    expectBlocked(future.rows,undefined,closed);
    for(const date of ["2027-01-00","2027-01-32","2027-02-01","invalid"])
      expectBlocked([...c.rows,{...pac.rows[0],date}],"2027-01-10",closed);
    for(const cutoff of ["2027-01-20","2027-01-32","2027-02-01",null])
      expectBlocked(c.rows,cutoff,closed);
  }
  const own=composeCommercial(f,pac,PACAS_ID);
  for(const closed of [false,true]){
    const invalid=commercialProjection(own.rows,own.targets,c.month,"2027-01-20",ctx,closed);
    assert.equal(invalid.projectedNet,null);
    assert.notEqual(invalid.projectionProvisional,true);
    assert.match(invalid.projectionReason,/Fechas no válidas/);
    const valid=commercialProjection(own.rows,own.targets,c.month,"2027-01-10",ctx,closed);
    assert.equal(valid.projectedNet,31000n);
    assert.equal(valid.globalDate,"2027-01-10");
    assert.equal(valid.observedDaily,10000n);
    assert.equal(valid.projectionProvisional,true);
  }
  const today=composeCommercial(f,source([capture("2027-01-01","100"),
    capture("2027-01-11","100")],null,"2027-01"));
  assert.equal(evaluate(today.rows).projectedNet,338182n);
  assert.equal(evaluate(today.rows,undefined,true).projectedNet,341000n);
  assert.equal(evaluate(today.rows,undefined,true).projectionProvisional,true);
  assert.deepEqual(metrics(composeCommercial(f,pac,branchId)),metrics(f));
});
