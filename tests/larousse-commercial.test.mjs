import { roundRatio } from "../lib/larousse-commercial.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  commercialMetrics,
  hasIncompleteReportedSales,
  commercialGoalMetrics,
  commercialCutoffDate,
  commercialProjection,
  formatHundredths,
  percent,
  ratioHundredths,
  validateCommercial,
} from "../lib/larousse-commercial.mjs";
const row = (patch = {}) => ({
  cut_id: "c",
  revision_id: "r",
  date: "2026-11-01",
  branch_id: "a",
  state: "PENDING_REVIEW",
  net_sales: "100.10",
  declared_total: "120.10",
  cut_expenses: "0",
  count: 1,
  source_kind: "OPS",
  historical: false,
  tickets: "3",
  footfall: "5",
  pieces: "7",
  ...patch,
});
const target = [{ branch_id: "a", amount: "200.00" }];
test("commercial total includes existing reportable states and excludes history; exact same-population average", () => {
  const rows = [
    row(),
    row({
      cut_id: "d",
      revision_id: "s",
      state: "APPROVED",
      net_sales: "0.20",
      tickets: "2",
    }),
  ];
  const m = commercialMetrics(rows, target);
  assert.equal(m.sales.net, 10030n);
  assert.equal(m.target, 20000n);
  assert.equal(percent(m.fullNet, m.target), "50.15%");
  assert.equal(m.remaining, 9970n);
  assert.equal(m.average, 2006n);
  assert.equal(m.tickets.value, 5n);
  assert.equal(m.confirmed.net, 20n);
  assert.equal(m.pieces.value, 14n);
  assert.equal(m.footfall.value, 10n);
  assert.equal(percent(1n, 3n), "33.33%");
  assert.equal(percent(2n, 3n), "66.67%");
});
test("historical activity is preserved separately and cannot fabricate monthly compliance or mix ticket denominator", () => {
  const historical = row({
    cut_id: "h",
    revision_id: "hr",
    source_kind: "APPSHEET",
    historical: true,
    state: "HISTORICO_SIN_REVISAR",
    net_sales: null,
    tickets: "1000",
  });
  const m = commercialMetrics([row(), historical], target);
  assert.equal(m.sales.net, 10010n);
  assert.equal(m.historical.length, 1);
  assert.equal(m.fullNet, null);
  assert.equal(percent(m.fullNet, m.target), "No disponible");
  assert.equal(m.remaining, null);
  assert.equal(m.average, 3337n);
  assert.equal(m.tickets.value, 3n);
});
test("missing targets, activity, net, zero tickets and no reports stay unavailable; above-goal remaining zero", () => {
  assert.equal(commercialMetrics([row()], []).target, null);
  assert.equal(
    commercialMetrics([row()], [...target, { branch_id: "b", amount: null }])
      .target,
    null,
  );
  assert.equal(
    commercialMetrics([row({ tickets: null })], target).average,
    null,
  );
  assert.equal(
    commercialMetrics([row({ net_sales: null })], target).average,
    null,
  );
  assert.equal(
    commercialMetrics([row({ tickets: "0" })], target).average,
    null,
  );
  assert.equal(commercialMetrics([], target).fullNet, null);
  assert.equal(
    commercialMetrics([row({ net_sales: "300" })], target).remaining,
    0n,
  );
  assert.equal(
    commercialMetrics([row()], [{ branch_id: "a", amount: "0" }]).remaining,
    null,
  );
});
test("each branch KPI uses scoped targets and data; shares sum to 100% for complete exact population", () => {
  const rows = [
      row(),
      row({
        cut_id: "b",
        revision_id: "br",
        branch_id: "b",
        net_sales: "99.90",
      }),
    ],
    targets = [...target, { branch_id: "b", amount: "300.00" }];
  const all = commercialMetrics(rows, targets);
  assert.equal(all.target, 50000n);
  const a = commercialMetrics(
    rows.filter((r) => r.branch_id === "a"),
    targets.filter((t) => t.branch_id === "a"),
  );
  assert.equal(a.target, 20000n);
  assert.equal(percent(a.fullNet, all.fullNet), "50.05%");
  assert.equal(a.tickets.value, 3n);
});
test("V2 validates target coverage, historical provenance, units and V1 duplicate/scope guards", () => {
  const data = {
    schema: "finance-bi-commercial-v2",
    month: "2026-11",
    queried_at: new Date().toISOString(),
    branches: [{ id: "a", name: "A" }],
    rows: [row()],
    targets: target,
  };
  assert.equal(validateCommercial(data, "2026-11", null).rows.length, 1);
  for (const change of [
    { targets: [] },
    { targets: [{ branch_id: "b", amount: "1" }] },
    { targets: [{ branch_id: "a", amount: "1.001" }] },
    { rows: [row({ historical: true })] },
    { rows: [row({ tickets: 3 })] },
    { rows: [row(), row()] },
  ])
    assert.throws(() =>
      validateCommercial({ ...data, ...change }, "2026-11", null),
    );
  assert.throws(() => validateCommercial(data, "2026-11", "b"));
});
test("an enabled target branch without reports does not silently become zero sales in the global compliance", () => {
  const m = commercialMetrics(
    [row()],
    [...target, { branch_id: "b", amount: "300" }],
  );
  assert.equal(m.target, 50000n);
  assert.equal(m.fullNet, null);
  assert.equal(m.remaining, null);
});

test("BI-01 conversion and pieces/ticket use ratio of totals, not mean of daily ratios", () => {
  const m = commercialMetrics([
    row({ cut_id: "one", tickets: "1", footfall: "10", pieces: "2" }),
    row({ cut_id: "two", date: "2026-11-02", tickets: "90", footfall: "100", pieces: "270" }),
  ], target);
  assert.equal(m.tickets.value, 91n);
  assert.equal(m.footfall.value, 110n);
  assert.equal(m.pieces.value, 272n);
  assert.equal(m.conversion, 8273n);
  assert.equal(formatHundredths(m.conversion, "%"), "82.73%");
  assert.equal(m.piecesPerTicket, 299n);
  assert.equal(formatHundredths(m.piecesPerTicket), "2.99");
  assert.equal(ratioHundredths(1n, 0n), null);
  assert.equal(ratioHundredths(null, 1n), null);
});

test("BI-01 null activity and zero divisors fail closed without contaminating other metrics", () => {
  assert.equal(commercialMetrics([row({ tickets: null })], target).conversion, null);
  assert.equal(commercialMetrics([row({ tickets: null })], target).piecesPerTicket, null);
  assert.equal(commercialMetrics([row({ footfall: null })], target).conversion, null);
  assert.equal(commercialMetrics([row({ footfall: "0" })], target).conversion, null);
  assert.equal(commercialMetrics([row({ tickets: "0" })], target).piecesPerTicket, null);
  assert.equal(commercialMetrics([row({ tickets: "0" })], target).conversion, 0n);
  assert.equal(formatHundredths(null, "%"), "No disponible");
  assert.equal(formatHundredths(0n, "%"), "0.00%");
  const history = row({ cut_id: "hist", source_kind: "APPSHEET", historical: true,
    state: "HISTORICO_SIN_REVISAR", tickets: "99999", pieces: "99999", footfall: "99999", net_sales: null });
  const m = commercialMetrics([row(), history], target);
  assert.equal(m.tickets.value, 3n);
  assert.equal(m.conversion, 6000n);
  assert.equal(m.piecesPerTicket, 233n);
});

test("BI-02 reconstructs original natural-day projection and observed-date rhythm independently", () => {
  const r = row({ date: "2026-11-04", net_sales: "53812.00", tickets: "71", footfall: "115" });
  const globalDate = commercialCutoffDate([r], "2026-11");
  const p = commercialProjection([r], target, "2026-11", globalDate);
  assert.equal(globalDate, "2026-11-04");
  assert.equal(p.daysInMonth, 30);
  assert.equal(p.cutoffDay, 4);
  assert.equal(p.projectedNet, 40359000n); // $403,590 = $53,812 × 30/4
  assert.equal(p.observedDaily, 5381200n); // One distinct reported date, not four natural days
  assert.equal(p.reportedDates, 1);
  assert.equal(p.countedPairs, 1);
  assert.equal(p.expectedPairs, 4);
});

test("BI-02 forecast uses GLOBAL last date even with a selected branch behind", () => {
  const a = row({ date: "2026-11-04", branch_id: "a", net_sales: "53812.00" });
  const b = row({ cut_id: "b", date: "2026-11-07", branch_id: "b", net_sales: "100.00" });
  const global = commercialCutoffDate([a, b], "2026-11");
  const selected = commercialProjection([a], target, "2026-11", global);
  assert.equal(global, "2026-11-07");
  assert.equal(selected.scopedDate, "2026-11-04");
  assert.equal(selected.projectedNet, 23062286n); // $53,812 × 30 / 7
  assert.equal(selected.observedDaily, 5381200n); // $53,812 / 1 date
  assert.equal(selected.countedPairs, 1);
  assert.equal(selected.expectedPairs, 7);
  assert.equal(commercialCutoffDate([
    b, row({ cut_id: "historical", date: "2026-11-15", source_kind: "APPSHEET",
      historical: true, state: "HISTORICO_SIN_REVISAR", net_sales: null }),
  ], "2026-11"), "2026-11-07");
});

test("BI-11-01 suppresses projection when a selected branch has no commercial cuts", () => {
  const rows = [row({ date: "2026-11-04", net_sales: "53812.00" })];
  const selectedTargets = [...target, { branch_id: "b", amount: null }];
  const p = commercialProjection(rows, selectedTargets, "2026-11", "2026-11-07");
  assert.equal(commercialMetrics(rows, selectedTargets).complete, false);
  assert.equal(p.projectedNet, null);
  assert.equal(p.globalDate, "2026-11-07");
  assert.equal(p.observedDaily, 5381200n);
  // The missing branch is not part of an explicitly A-only selection.
  assert.equal(commercialProjection(rows, target, "2026-11", "2026-11-07").projectedNet, 23062286n);
});

test("BI-11-01 retains projection for covered branches with intermediate calendar gaps", () => {
  const rows = [
    row({ date: "2026-11-01", net_sales: "100.00" }),
    row({ cut_id: "a-4", revision_id: "r-a-4", date: "2026-11-04", net_sales: "200.00" }),
    row({ cut_id: "b-7", revision_id: "r-b-7", branch_id: "b", date: "2026-11-07", net_sales: "400.00" }),
  ];
  const selectedTargets = [{ branch_id: "a", amount: null }, { branch_id: "b", amount: null }];
  const globalDate = commercialCutoffDate(rows, "2026-11");
  const p = commercialProjection(rows, selectedTargets, "2026-11", globalDate);
  assert.equal(commercialMetrics(rows, selectedTargets).complete, true);
  assert.equal(p.projectedNet, 300000n); // $700 × 30 / global day 7
  assert.equal(p.observedDaily, 23333n); // $700 / 3 distinct reported dates
  assert.equal(p.cutoffDay, 7);
  assert.equal(p.countedPairs, 3);
  assert.equal(p.expectedPairs, 14);
  assert.ok(p.countedPairs < p.expectedPairs);
});

test("BI-02 current commercial sample reproduces audited net, projection and rhythm exactly", () => {
  const sales = [391950, 330283, 174337, 205962, 179572, 192028, 369022];
  const rows = sales.map((value, index) => row({
    cut_id: "nov-" + index,
    date: "2026-11-" + String(index + 1).padStart(2, "0"),
    net_sales: value + ".00",
  }));
  const p = commercialProjection(rows, target, "2026-11", commercialCutoffDate(rows, "2026-11"));
  assert.equal(p.projectedNet, 789923143n); // $7,899,231.43
  assert.equal(p.observedDaily, 26330771n); // $263,307.71
  assert.equal(p.reportedDates, 7);
  assert.equal(p.daysInMonth, 30);
});

test("BI-02 keeps incomplete, missing and invalid cutoff cases unavailable rather than inventing zero", () => {
  assert.equal(commercialProjection([], target, "2026-11", null).projectedNet, null);
  assert.equal(commercialProjection([row()], target, "2026-11", null).projectedNet, null);
  assert.equal(commercialProjection([row({ net_sales: null })], target, "2026-11", "2026-11-01").projectedNet, null);
  assert.equal(commercialProjection([row()], target, "2026-11", "2026-10-31").projectedNet, null);
  assert.equal(commercialProjection([row({ date: "2026-11-05" })], target, "2026-11", "2026-11-04").projectedNet, null);
  const mixed = [row(), row({ cut_id: "hist", state: "HISTORICO_SIN_REVISAR",
    historical: true, source_kind: "APPSHEET", net_sales: null })];
  assert.equal(commercialProjection(mixed, target, "2026-11", "2026-11-01").projectedNet, null);
  assert.equal(commercialProjection(mixed, target, "2026-11", "2026-11-01").observedDaily, null);
  const dated = [row({ date: "2026-11-01" }), row({ cut_id: "second", date: "2026-11-04" })];
  const p = commercialProjection(dated, target, "2026-11", "2026-11-04");
  assert.equal(p.reportedDates, 2);
  assert.equal(p.cutoffDay, 4);
  assert.equal(p.countedPairs, 2);
  assert.equal(p.expectedPairs, 4);
});

test("BI-02 handles February leap years, month bounds and no target for net-only projection", () => {
  const leap = row({ date: "2024-02-04", net_sales: "100.00" });
  const common = row({ date: "2025-02-04", net_sales: "100.00" });
  const a = commercialProjection([leap], [], "2024-02", "2024-02-04");
  const b = commercialProjection([common], [], "2025-02", "2025-02-04");
  assert.equal(a.daysInMonth, 29);
  assert.equal(a.projectedNet, 72500n);
  assert.equal(b.daysInMonth, 28);
  assert.equal(b.projectedNet, 70000n);
  assert.equal(commercialCutoffDate([row({ date: "2025-02-29" })], "2025-02"), null);
  assert.equal(commercialProjection([leap], target, "not-a-month", "2024-02-04").projectedNet, null);
});

import {
  completedThrough,coverageContext,obligationCoverage,
} from "../lib/larousse-coverage.mjs";
import { validateCommercialV3 } from "../lib/larousse-commercial.mjs";
import {
  branchDailyMetrics,coverageTimeline,withDailyCoverage,
} from "../lib/larousse-branch-series.mjs";

const lcId=n=>`20000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const lcA=lcId(1),lcB=lcId(2);
const lcMonth="2026-12";
const lcDate=d=>lcMonth+"-"+String(d).padStart(2,"0");
const lcBranches=[
  {id:lcA,name:"A",coverage_status:"KNOWN",required_from:null},
  {id:lcB,name:"B",coverage_status:"KNOWN",required_from:"2026-12-10"},
];

const lcTargets=lcBranches.map(b=>({
  branch_id:b.id,amount:"10000.00",updated_at:null,
}));

function lcRow(branch_id,day){
  return {
    branch_id,date:lcDate(day),
    cut_id:branch_id+"-"+day,
    revision_id:"revision-"+branch_id+"-"+day,
    count:1,state:"APPROVED",
    source_kind:"OPS",historical:false,
    net_sales:"100.00",declared_total:"100.00",
    cut_expenses:"0.00",tickets:"2",footfall:"5",pieces:"3",
  };
}

function lcFixture(day,omit=()=>false){
  const rows=[];
  for(let d=1;d<=day;d++){
    if(!omit(lcA,d))rows.push(lcRow(lcA,d));
    if(d>=10&&!omit(lcB,d))rows.push(lcRow(lcB,d));
  }

  return validateCommercialV3({
    schema:"finance-bi-commercial-v3",
    month:lcMonth,
    queried_at:lcDate(day+1)+"T06:00:00Z",
    branches:lcBranches,
    rows,targets:lcTargets,
  },lcMonth,null);
}

function lcProjection(data,globalDate,branch){
  const rows=data.rows.filter(r=>!branch||r.branch_id===branch);
  const targets=data.targets.filter(t=>!branch||t.branch_id===branch);
  return commercialProjection(
    rows,targets,lcMonth,globalDate,
    coverageContext(data.branches,lcMonth,data.queried_at),
  );
}

test("León Centro: closed operational days 9/11/13 and unchanged projection before activation",()=>{
  for(const [day,expected] of [[9,9],[10,11],[11,13]]){
    const data=lcFixture(day);
    const p=lcProjection(data,lcDate(day));

    assert.equal(p.expectedPairs,expected);
    assert.equal(p.countedPairs,expected);
    assert.equal(p.knownMissingPairs,0);
    assert.equal(p.cutoffDay,day);

    assert.equal(
      lcProjection(data,lcDate(day),lcA).projectedNet,
      310000n,
    );

    if(day===9)assert.equal(p.projectedNet,310000n);
    else{
      assert.equal(p.projectedNet,530000n);
      assert.equal(p.projectionThrough,lcDate(day));
    }

    const individual=lcProjection(data,lcDate(day),lcB);
    assert.equal(individual.expectedPairs,Math.max(0,day-9));
  }
});

test("León Centro: actual missing cut and entirely absent day remain visible",()=>{
  const missing=lcFixture(10,(id,d)=>id===lcB&&d===10);
  const p=lcProjection(missing,lcDate(10));

  assert.equal(p.expectedPairs,11);
  assert.equal(p.countedPairs,10);
  assert.equal(p.knownMissingPairs,1);
  assert.equal(p.projectedNet,null);

  const noDay10=lcFixture(10,(_,d)=>d===10);
  const q=lcProjection(noDay10,lcDate(9));

  assert.equal(q.expectedPairs,11);
  assert.equal(q.countedPairs,9);
  assert.equal(q.knownMissingPairs,2);
  assert.equal(q.cutoffDay,9);
  assert.equal(q.projectedNet,null);

  const before=lcProjection(
    lcFixture(11,(id,d)=>id===lcB&&d===10),
    lcDate(11),
  );

  assert.equal(before.expectedPairs,13);
  assert.equal(before.countedPairs,12);
  assert.deepEqual(before.missing,[{
    branch_id:lcB,date:"2026-12-10",
  }]);
});

test("León Centro: Mexico midnight, historical and partial day boundaries",()=>{
  assert.equal(completedThrough(
    lcMonth,"2026-12-11T05:59:59Z"),"2026-12-09");
  assert.equal(completedThrough(
    lcMonth,"2026-12-11T06:00:00Z"),"2026-12-10");
  assert.equal(completedThrough(
    "2026-11","2026-12-11T06:00:00Z"),"2026-11-30");
  assert.equal(completedThrough(
    "2027-01","2026-12-11T06:00:00Z"),null);

  const ctx=coverageContext(
    lcBranches,"2026-11","2026-12-11T06:00:00Z");
  const historical=obligationCoverage(
    [],[lcA,lcB],"2026-11-01","2026-11-30",ctx);

  assert.equal(historical.expectedPairs,30);
  assert.equal(historical.missing.some(x=>x.branch_id===lcB),false);

  const data=lcFixture(10);
  data.queried_at="2026-12-10T20:00:00Z";

  const partial=lcProjection(data,"2026-12-10");

  assert.equal(partial.expectedPairs,9);
  assert.equal(partial.countedPairs,9);
  assert.equal(partial.cutoffDay,10);
});

test("León Centro: early records never satisfy obligations; sales stay present",()=>{
  const data=lcFixture(10);
  const early=lcRow(lcB,9);
  data.rows.push(early);

  const p=lcProjection(data,lcDate(10));

  assert.equal(p.expectedPairs,11);
  assert.equal(p.countedPairs,11);
  assert.ok(data.rows.includes(early));
  assert.equal(p.knownMissingPairs,0);
});

test("León Centro: unknown date cannot turn into null or false zero",()=>{
  const data=lcFixture(10,(id,d)=>id===lcA&&d===10);

  for(const branch of [
    {id:lcB,name:"B",coverage_status:"UNAVAILABLE"},
    {id:lcB,name:"B",coverage_status:"KNOWN"},
    {id:lcB,name:"B",coverage_status:"KNOWN",required_from:"2026-02-30"},
  ]){
    const validated=validateCommercialV3({
      ...data,branches:[lcBranches[0],branch],
    },lcMonth,null);

    assert.equal(validated.branches[1].coverage_status,"UNAVAILABLE");
    assert.equal(Object.hasOwn(validated.branches[1],"required_from"),false);
    assert.deepEqual(validated.rows,data.rows);

    const p=lcProjection(validated,lcDate(10));

    assert.equal(p.expectedPairs,null);
    assert.equal(p.knownExpectedPairs,10);
    assert.equal(p.knownMissingPairs,1);
    assert.deepEqual(p.unknownIds,[lcB]);
    assert.equal(p.projectedNet,null);
  }
});

test("León Centro: daily obligations extend beyond the last reported cut",()=>{
  const data=lcFixture(10,(_,d)=>d===10);
  const ctx=coverageContext(data.branches,lcMonth,data.queried_at);
  const dates=coverageTimeline(data.rows,ctx);

  assert.equal(dates.at(-1),"2026-12-10");

  const measured=branchDailyMetrics(
    data.rows,dates,[lcA,lcB],"consolidated");

  const covered=withDailyCoverage(measured,data.rows,ctx);
  const days=covered[0].days;

  assert.equal(days[8].cuts.expected,1);
  assert.equal(days[9].cuts.expected,2);
  assert.deepEqual(days[9].cuts.missingIds,[lcA,lcB]);

  for(let i=0;i<days.length;i++)
    assert.equal(days[i].net,measured[0].days[i].net);
});


test("A01: pre-effective cuts do not change global divisor or goal progress", () => {
  const data = lcFixture(9, (id, day) => id === lcA && day === 9);
  const ctx = coverageContext(data.branches, lcMonth, data.queried_at);

  const control = commercialCutoffDate(data.rows, lcMonth, ctx);
  assert.equal(control, lcDate(8));
  assert.equal(commercialGoalMetrics(data.rows, data.targets, ctx).fullNet, 80000n);

  const early = lcRow(lcB, 9);
  data.rows.push(early);
  const snapshot = structuredClone(data);

  const cutoff = commercialCutoffDate(data.rows, lcMonth, ctx);
  assert.equal(cutoff, lcDate(8));

  const p = lcProjection(data, cutoff);
  assert.equal(p.countedPairs, 8);
  assert.equal(p.expectedPairs, 9);
  assert.equal(p.cutoffDay, 8);
  assert.equal(p.projectedNet, null);
  assert.equal(p.projectionThrough, lcDate(9));
  assert.match(p.projectionReason, /Faltan cortes exigibles/);

  const goal = commercialGoalMetrics(data.rows, data.targets, ctx);
  assert.equal(goal.fullNet, 80000n);
  assert.equal(goal.target, 2000000n);
  assert.equal(goal.remaining, 1920000n);
  assert.equal(percent(goal.fullNet, goal.target), "4.00%");

  const reported = commercialMetrics(data.rows, data.targets);
  assert.equal(reported.sales.knownNet, 90000n);
  assert.equal(reported.fullNet, 90000n);
  assert.equal(reported.tickets.value, 18n);

  const scoped = lcProjection(data, cutoff, lcA);
  assert.equal(scoped.cutoffDay, 8);
  assert.equal(scoped.projectedNet, 310000n);

  const individual = commercialGoalMetrics(
    data.rows.filter(r => r.branch_id === lcA),
    data.targets.filter(t => t.branch_id === lcA),
    ctx,
  );
  assert.equal(individual.fullNet, 80000n);
  assert.equal(individual.target, 1000000n);

  const earlyOnly = commercialGoalMetrics(
    [early],
    data.targets.filter(t => t.branch_id === lcB),
    ctx,
  );
  assert.equal(earlyOnly.fullNet, null);
  assert.equal(earlyOnly.target, 1000000n);

  assert.deepEqual(data, snapshot);
});

test("A01: eligible day 10 advances global cutoff and goal without erasing day 9", () => {
  const data = lcFixture(9, (id, day) => id === lcA && day === 9);
  data.rows.push(lcRow(lcB, 9), lcRow(lcB, 10));
  data.queried_at = "2026-12-11T06:00:00Z";

  const snapshot = structuredClone(data);
  const ctx = coverageContext(data.branches, lcMonth, data.queried_at);
  const cutoff = commercialCutoffDate(data.rows, lcMonth, ctx);

  assert.equal(cutoff, lcDate(10));

  const p = lcProjection(data, cutoff);
  assert.equal(p.countedPairs, 9);
  assert.equal(p.expectedPairs, 11);
  assert.equal(p.cutoffDay, 10);
  assert.equal(p.projectedNet, null);

  const goal = commercialGoalMetrics(data.rows, data.targets, ctx);
  assert.equal(goal.fullNet, 90000n);
  assert.equal(goal.target, 2000000n);
  assert.equal(goal.remaining, 1910000n);
  assert.equal(commercialMetrics(data.rows, data.targets).sales.knownNet, 100000n);

  const scoped = lcProjection(data, cutoff, lcA);
  assert.equal(scoped.cutoffDay, 10);
  assert.equal(scoped.projectedNet, 248000n);

  const leon = commercialGoalMetrics(
    data.rows.filter(r => r.branch_id === lcB),
    data.targets.filter(t => t.branch_id === lcB),
    ctx,
  );

  assert.equal(leon.fullNet, 10000n);
  assert.equal(leon.target, 1000000n);
  assert.equal(leon.remaining, 990000n);

  assert.deepEqual(data, snapshot);
});


test("Avisos: solo se excusa una ausencia sin obligaciones cerradas verificadas", () => {
  const branches = [...Array.from({length:8}, (_, i) => ({
    id:lcId(i+10), name:"Ficticia "+i, coverage_status:"KNOWN", required_from:null,
  })), lcBranches[1]];
  const targets = branches.map(b=>({branch_id:b.id,amount:"10000.00",updated_at:null}));
  const rows = (days, leon=false) => [
    ...branches.slice(0,8).flatMap(b=>Array.from({length:days},(_,i)=>lcRow(b.id,i+1))),
    ...(leon?[lcRow(lcB,10)]:[]),
  ];
  const cases = [
    ["antes", "2026-12-09T18:00:00Z", rows(8), branches, false, 64, 64],
    ["abierto", "2026-12-10T18:00:00Z", rows(9), branches, false, 72, 72],
    ["abierto con corte del día", "2026-12-10T18:00:00Z", [...rows(9),lcRow(branches[0].id,10)], branches, false, 72, 72],
    ["cerrado", "2026-12-11T06:00:00Z", rows(10), branches, true, 80, 81],
    ["cerrado sin cortes del día", "2026-12-11T06:00:00Z", rows(9), branches, true, 72, 81],
    ["León válido, falta día 4 en otra sucursal", "2026-12-11T06:00:00Z",
      rows(10,true).filter(r => r.branch_id !== branches[0].id || r.date !== lcDate(4)), branches, true, 80, 81],
    ["válido", "2026-12-11T06:00:00Z", rows(10,true), branches, false, 81, 81],
    ["válido abierto", "2026-12-10T18:00:00Z", rows(9,true), branches, false, 72, 72],
    ["otra falta", "2026-12-10T18:00:00Z", rows(9).slice(1), branches, true, 71, 72],
    ["otra sucursal ausente", "2026-12-10T18:00:00Z", rows(9).slice(9), branches, true, 63, 72],
    ["histórico", "2026-12-10T18:00:00Z", [...rows(9).slice(1),
      {...rows(9)[0],historical:true,source_kind:"APPSHEET",state:"HISTORICO_SIN_REVISAR",net_sales:null}], branches, true, 71, 72],
    ["neto no comparable", "2026-12-10T18:00:00Z", [{...rows(9)[0],net_sales:null},...rows(9).slice(1)], branches, true, 72, 72],
    ["vigencia desconocida", "2026-12-10T18:00:00Z", rows(9),
      [...branches.slice(0,8),{id:lcB,name:"B",coverage_status:"UNAVAILABLE"}], true,72,null],
  ];
  for (const [label, queriedAt, data, catalog, warn, observed, expected] of cases) {
    const ctx = coverageContext(catalog, lcMonth, queriedAt);
    const metrics = commercialMetrics(data, targets);
    const goal = commercialGoalMetrics(data, targets, ctx);
    const cutoff = commercialCutoffDate(data, lcMonth, ctx);
    const projection = commercialProjection(data, targets, lcMonth, cutoff, ctx);
    const snapshot = structuredClone({data, targets, ctx, metrics, goal, projection});
    assert.equal(hasIncompleteReportedSales(data, targets, ctx, metrics), warn, label);
    assert.equal(projection.countedPairs, observed, label);
    assert.equal(projection.expectedPairs, expected, label);
    assert.deepEqual({data, targets, ctx, metrics, goal, projection}, snapshot, label);
    assert.deepEqual(commercialMetrics(data, targets), metrics, label);
    assert.deepEqual(commercialGoalMetrics(data, targets, ctx), goal, label);
    assert.deepEqual(commercialProjection(data, targets, lcMonth, cutoff, ctx), projection, label);
    if (label === "León válido, falta día 4 en otra sucursal") {
      assert.equal(metrics.complete, true);
      const scoped = data.filter(r => r.branch_id === branches[0].id);
      assert.equal(hasIncompleteReportedSales(scoped, targets.slice(0,1), ctx), true);
      assert.equal(hasIncompleteReportedSales(data.filter(r => r.branch_id === lcB), targets.slice(-1), ctx), false);
    }
    if (label === "abierto") {
      assert.equal(ctx.through, lcDate(9));
      assert.equal(metrics.complete, false);
      assert.equal(metrics.fullNet, null);
      assert.equal(metrics.sales.knownNet, 720000n);
      assert.equal(goal.fullNet, 720000n);
      assert.equal(projection.cutoffDay, 9);
      assert.equal(projection.projectedNet, 2480000n);
      assert.equal(hasIncompleteReportedSales(data.slice(0,9), targets.slice(0,1), ctx), false);
      assert.equal(hasIncompleteReportedSales([], targets.slice(-1), ctx), false);
    }
    if (label === "abierto con corte del día") assert.equal(projection.cutoffDay, 10);
    if (label === "cerrado sin cortes del día") assert.equal(projection.cutoffDay, 9);
    if (label === "cerrado") assert.equal(hasIncompleteReportedSales([], targets.slice(-1), ctx), true);
    if (label === "vigencia desconocida") assert.equal(hasIncompleteReportedSales([], targets.slice(-1), ctx), true);
  }
});

test("Proyección al cierre CDMX: 171/171, detalle y filtros", () => {
  const branches = [...Array.from({length:8}, (_,i) => ({...lcBranches[0], id:lcId(10+i)})), lcBranches[1]];
  const targets = branches.map(b => ({...lcTargets[0], branch_id:b.id}));
  const rows = branches.flatMap(b => Array.from({length:b.id === lcB ? 11 : 20}, (_,i) => ({
    ...lcRow(b.id, i + (b.id === lcB ? 10 : 1)), net_sales:b.id === lcB ? "10000" : "1250",
  })));
  rows.push({...lcRow(branches[0].id,21), net_sales:"50000"}, lcRow(lcB,9));
  const ctx = coverageContext(branches, lcMonth, "2026-12-21T18:00:00Z");
  const project = (r,t,closed=false) => commercialProjection(r,t,lcMonth,lcDate(21),ctx,closed);
  const all = project(rows,targets);
  assert.deepEqual([all.countedPairs,all.expectedPairs,all.projectedNet], [171,171,53000000n]);
  assert.equal(all.projectionThrough, lcDate(20));
  let sum = 0n;
  for (const t of targets) {
    const scoped = rows.filter(r => r.branch_id === t.branch_id);
    const detail = project(scoped,[t],true).projectedNet;
    assert.equal(detail, t.branch_id === lcB ? 22000000n : 3875000n);
    sum += detail;
    if (t.branch_id === lcB) assert.equal(project(scoped,[t]).projectedNet, detail);
    if (t === targets[0]) assert.equal(project(scoped,[t]).projectedNet, roundRatio(7500000n*31n,21n));
  }
  assert.equal(sum, all.projectedNet);
  assert.equal(project(rows.slice(1),targets).projectedNet,null);
  assert.equal(project([{...rows[0],net_sales:null},...rows.slice(1)],targets).projectedNet,null);
});

test("Dos altas iguales: redondeo individual, cierre de mes y enero histórico", () => {
  const branches = lcBranches.map(b => ({...b, required_from:lcDate(10)}));
  for (const end of [10,12,31]) {
    const time = end === 31 ? "2027-01-01T06:00:00Z" : lcDate(end+1)+"T06:00:00Z";
    const ctx = coverageContext(branches,lcMonth,time);
    const rows = branches.flatMap(b => Array.from({length:end-9}, (_,i) => ({
      ...lcRow(b.id,10+i), net_sales:i ? "0.00" : "0.01",
    })));
    assert.equal(commercialProjection(rows,lcTargets,lcMonth,lcDate(end),ctx).projectedNet,
      end === 10 ? 44n : end === 12 ? 14n : 2n);
  }
  const month = "2027-01", date = month+"-21";
  const ctx = coverageContext(branches,month,date+"T18:00:00Z");
  const rows = branches.map(b => ({...lcRow(b.id,21),date}));
  assert.equal(commercialProjection(rows,lcTargets,month,date,ctx).projectedNet,
    commercialProjection(rows,lcTargets,month,date).projectedNet);
});

test("El alta en el día abierto cambia el método de Todas antes de aportar", () => {
  const branches = [...Array.from({length:8}, (_,i) => ({...lcBranches[0], id:lcId(10+i)})), lcBranches[1]];
  const targets = branches.map(b => ({...lcTargets[0], branch_id:b.id}));
  const rows = branches.slice(0,8).flatMap(b => Array.from({length:9}, (_,i) => lcRow(b.id,i+1)));
  const history = targets[0], leon = targets.at(-1);
  const open = {...lcRow(history.branch_id,10), net_sales:"900.00"};
  const cases = [
    ["2026-12-10T05:59:59Z", [], lcDate(9), null, 64, 2480000n, null],
    ["2026-12-10T06:00:00Z", [open], lcDate(10), lcDate(9), 72, 2480000n, null],
    ["2026-12-11T05:59:59Z", [open,lcRow(lcB,10)], lcDate(10), lcDate(9), 72, 2480000n, null],
    ["2026-12-11T06:00:00Z", [...branches.slice(1).map(b => lcRow(b.id,10)),open], lcDate(10), lcDate(10), 81, 2948000n, 220000n],
  ];
  for (const [time, extra, global, through, pairs, total, leonNet] of cases) {
    const ctx = coverageContext(branches,lcMonth,time);
    const project = (selected, closed = false) => commercialProjection(
      [...rows,...extra].filter(r => selected.some(t => t.branch_id === r.branch_id)),
      selected,lcMonth,global,ctx,closed);
    const all = project(targets);
    assert.equal(all.projectionThrough ?? null, through, time);
    assert.deepEqual([all.countedPairs,all.expectedPairs,all.projectedNet],[pairs,pairs,total],time);
    assert.equal(project([leon]).projectedNet,leonNet,time);
    assert.equal(project([history]).projectedNet,extra.length ? 558000n : 310000n,time);
    if (through === lcDate(9)) assert.equal(project([history],true).projectedNet,310000n,time);
  }
});
