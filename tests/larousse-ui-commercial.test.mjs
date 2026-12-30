import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commercialProjection } from "../lib/larousse-commercial.mjs";

const src = readFileSync(new URL("../components/LaRousseDashboard.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const { projectedPerformanceTier, compareProjectedCompliance } = await import("../lib/larousse-performance.mjs");

test("BI-01 shows conversion and pieces/ticket from the audited same-population metrics", () => {
  assert.ok(src.includes('label="Conversión" value={formatHundredths(m.conversion, "%")}'));
  assert.ok(src.includes('label="Piezas por ticket" value={formatHundredths(m.piecesPerTicket)}'));
  assert.ok(src.includes("commercialMetrics(rows, data?.targets || [])"));
});

test("BI-02 queries the unfiltered month to preserve the GLOBAL cutoff with a selected branch", () => {
  assert.ok(src.includes('branch ? read("").catch(() => null)'));
  assert.ok(src.includes("const globalData = branch ? global : selected;"));
  assert.match(src, /setGlobalCutoff\(commercialCutoffDate\(\s*\(globalData\?\.rows \|\| \[\]\)\.filter\(row=>!branch\|\|branch===PACAS_ID\|\|row\.branch_id!==PACAS_ID\), month,\s*coverageContext\(globalData\?\.branches, month, globalData\?\.queried_at\),\s*\)\)/);
  assert.ok(src.includes("setGlobalCutoff(commercialCutoffDate("));
  assert.ok(src.includes("commercialProjection(rows, data?.targets || [], month, globalCutoff, coverage)"));
  assert.ok(!src.includes("setGlobalCutoff(commercialCutoffDate(selected.rows"));
});

test("BI-02 labels projected close, observed rhythm, global cutoff and keeps history separate", () => {
  for (const label of ["Proyección de cierre", "Ritmo diario de venta", "Corte global"])
    assert.ok(src.includes(label), "Missing label: " + label);
  assert.ok(src.includes("<History data={data}"));
  assert.ok(src.includes('version: "3"'));
});


test("desempeño por sucursal colors use projected compliance, not accumulated sales", () => {
  assert.equal(projectedPerformanceTier(10000n, 10000n), "high");
  assert.equal(projectedPerformanceTier(11500n, 10000n), "high");
  assert.equal(projectedPerformanceTier(9999n, 10000n), "medium");
  assert.equal(projectedPerformanceTier(8000n, 10000n), "medium");
  assert.equal(projectedPerformanceTier(7999n, 10000n), "low");
  assert.equal(projectedPerformanceTier(0n, 10000n), "low");
  assert.equal(projectedPerformanceTier(null, 10000n), null);
  assert.equal(projectedPerformanceTier(9000n, null), null);
  assert.equal(projectedPerformanceTier(0n, 0n), null);
  assert.equal(projectedPerformanceTier(-1n, 10000n), null);
  assert.match(src, /projectedPerformanceTier\(b\.projection\.projectedNet, b\.m\.target\)/);
  assert.match(src, /className="lr2-panel lr15-branch-performance"/);
  assert.match(css, /\.lr15-performance-high > td/);
  assert.match(css, /\.lr15-performance-medium > td/);
  assert.match(css, /\.lr15-performance-low > td/);
  assert.match(css, /\.lr15-performance-neutral > td/);
});


test("ranking sorts by exact projected compliance descending, not accumulated sales", () => {
  const branch = (id, name, projectedNet, target, sales) =>
    ({ id, name, projection: { projectedNet }, m: { target, sales: { knownNet: sales } } });
  const ranked = [
    branch("pepsi", "Pepsi", 7999n, 10000n, 1000000n),
    branch("lazaro", "Lázaro", 10001n, 10000n, 500n),
    branch("cam", "Camelinas", 9000n, 10000n, 900n),
    branch("none", "Sin meta", 600000n, null, 90000000n),
    branch("centro", "Centro", 30000n, 30000n, 10000n),
    branch("empty", "Sin proyección", null, 10000n, 800n),
    branch("zero", "Meta cero", 50000n, 0n, 800n),
  ].sort(compareProjectedCompliance);
  assert.deepEqual(ranked.map((item) => item.id),
    ["lazaro", "centro", "cam", "pepsi", "zero", "none", "empty"]);
  assert.match(src, /\.sort\(compareProjectedCompliance\)/);
  assert.match(src, /<th>Cumplimiento proyectado<\/th>/);
  assert.doesNotMatch(src, /a\.m\.sales\.knownNet === b\.m\.sales\.knownNet/);
});

test("ranking compares fractions exactly and breaks ties deterministically by branch", () => {
  const branch = (id, name, projectedNet, target) =>
    ({ id, name, projection: { projectedNet }, m: { target } });
  const huge = 999999999999999999999999999999n;
  const sorted = [
    branch("lower", "Zeta", huge, huge + 1n),
    branch("higher", "Beta", huge, huge),
    branch("tie-z", "Zeta", 10n, 10n),
    branch("tie-a", "Águila", 50n, 50n),
  ].sort(compareProjectedCompliance);
  assert.deepEqual(sorted.map(x => x.id),
    ["tie-a", "higher", "tie-z", "lower"]);
  assert.equal(compareProjectedCompliance(branch("a", "A", 0n, 100n), branch("b", "B", null, 100n)), -1);
});

test("forecast summarizes missing branch-day cuts in legible concise language", () => {
  assert.match(src, /const missingCuts = forecast\.knownMissingPairs;/);
  assert.match(src, /forecast\.countedPairs\}\/\{forecast\.expectedPairs\}/);
  assert.match(src, /missingCuts === 1 \? "corte faltante" : "cortes faltantes"/);
  assert.doesNotMatch(src, /Cobertura de fechas parcial:/);
  assert.match(src, /lr7-forecast-warning\{display:block;font-size:12px/);
  assert.match(css, /\.lr8-forecast-support \{ align-self:stretch; width:100%/);
});

test("Branch performance renders missing cuts (0 green, 1+ red) in desktop and mobile", () => {
  assert.match(src, /function branchMissingCuts\(projection\)/);
  assert.match(src, /projection\.knownMissingPairs/);
  assert.match(src, /<th>\{data.pacasStatus\?"Registros faltantes":"Cortes faltantes"\}<\/th>/);
  assert.match(src, /<dt>\{b.id===PACAS_ID\?"Capturas faltantes":"Cortes faltantes"\}<\/dt>/);
  assert.equal(src.split("<MissingCuts projection={b.projection} capture={b.id===PACAS_ID} />").length - 1, 2);
  assert.match(src, /missing === 0 \? "zero" : "alert"/);
  assert.match(src, /missing === null \? "unavailable"/);
  assert.match(css, /\.lr15-missing-cuts--zero\{color:#146b38/);
  assert.match(css, /\.lr15-missing-cuts--alert\{color:#9e2621/);
  assert.doesNotMatch(src, /Cortes reportados/);
});
test("Missing cuts are 1 for 15/16, 0 for 16/16, and unavailable without a global cutoff", () => {
  const date = day => "2026-11-" + String(day).padStart(2, "0");
  const row = (day, state = "APPROVED") => ({
    branch_id: "PONIENTE", date: date(day),
    source_kind: "OPS", historical: false, state, net_sales: "100.00",
    tickets: "1", footfall: "2", pieces: "1",
  });
  const target = [{ branch_id: "PONIENTE", amount: "10000.00" }];
  const globalCutoff = date(16);
  const fifteen = Array.from({ length: 15 }, (_, i) => row(i + 1));
  const partial = commercialProjection(fifteen, target, "2026-11", globalCutoff);
  assert.equal(partial.countedPairs, 15);
  assert.equal(partial.cutoffDay, 16);
  const missing = (projection) => projection.cutoffDay === null ? null :
    Math.max(0, projection.cutoffDay - projection.countedPairs);
  assert.equal(missing(partial), 1);
  const full = commercialProjection([...fifteen, row(16,"PENDING_REVIEW")], target, "2026-11", globalCutoff);
  assert.equal(full.countedPairs, 16);
  assert.equal(full.cutoffDay, 16);
  assert.equal(missing(full), 0);
  const duplicated = commercialProjection([...fifteen, row(15)], target, "2026-11", globalCutoff);
  assert.equal(duplicated.countedPairs, 15);
  assert.equal(missing(duplicated), 1);
  const noCutoff = commercialProjection(fifteen, target, "2026-11", null);
  assert.equal(noCutoff.cutoffDay, null);
  assert.equal(missing(noCutoff), null);
});


test("F02: reported-sales completeness notice does not contradict goal progress", () => {
  const source = src;
  assert.ok(source.includes('(rows.length > 0 || forecast.knownMissingPairs > 0) && reportedIncomplete && <span>Venta mensual reportada incompleta: faltan datos comparables de una o más sucursales.</span>'));
  assert.ok(source.includes("reportedIncomplete = hasIncompleteReportedSales(rows, data?.targets || [], coverage, m, forecast)"));
  assert.ok(source.includes('reportedIncomplete && <p className="lr3-note">Ranking parcial:'));
  assert.ok(source.includes("overall={mixed&&reportedIncomplete?{...m,complete:false}:m} reportedIncomplete={reportedIncomplete}"));
  assert.ok(source.includes("overall.complete ? b.m.fullNet : null"));
  assert.ok(source.includes('note={(!m.complete||mixed&&reportedIncomplete) && rows.length ? "Subtotal disponible'));
  assert.ok(!source.includes("Venta mensual incompleta: no se calcula el avance"));
  assert.ok(source.includes("<GoalProgress metrics={goal} />"));
  assert.ok(source.includes("Sin datos suficientes para calcular el avance"));
});

test("F01 store indicators consistently explain the separate La Rousse cohort",()=>{
  assert.match(src, /<Card label="Afluencia" value=\{number\(m.footfall.value\)\} \/>/);
  assert.match(src, /aria-describedby=\{activityNote \? "lr8-activity-scope" : undefined\}/);
  assert.equal(src.split('id="lr8-activity-scope"').length-1,1);
  assert.doesNotMatch(src,/note=\{activityNote/);
  assert.match(src, /Solo ventas incluyen Pacas MX\. Los indicadores de tienda corresponden exclusivamente a La Rousse/);
  assert.match(src, /if\(indicator!=="net"&&day.activityCuts\)day=\{\.\.\.day,cuts:day.activityCuts\}/);
  assert.doesNotMatch(src,/Ventas y afluencia incluyen Pacas MX/);
});

test("F03 provisional global goal is explicitly scoped to the positive-target cohort",()=>{
  assert.match(src,/goal = commercialGoalDisplayMetrics\(rows, data\?\.targets \|\| \[\], coverage, branch\)/);
  assert.match(src,/Avance provisional · sucursales con meta \(\{metrics.included\}\/\{metrics.total\}\)/);
  assert.match(src,/Pacas MX excluida por datos no comparables/);
  assert.match(src,/Faltan <strong>\{money\(metrics.remaining\)\}<\/strong>\{metrics.provisional && " · misma cohorte"\}/);
  assert.match(src,/goal: commercialGoalMetrics\(scopedRows, scopedTargets,/);
});

test("provisional Pacas projection is labelled in principal card and desktop/mobile ranking without hiding warnings",()=>{
  assert.match(src,/forecast\.projectionProvisional\?\s*"Proyección provisional":"Proyección de cierre"/);
  assert.match(src,/forecast\.projectedNet === null &&/);
  assert.match(src,/forecast\.projectedNet !== null && forecast\.projectionProvisional/);
  assert.match(src, /<summary>Detalle de proyección<\/summary>/);
  assert.doesNotMatch(src, /lr8-context-title/);
  assert.match(src,/b\.projection\.projectionProvisional&&<small> Proyección provisional<\/small>/);
  assert.match(src,/b\.projection\.projectionProvisional\s*\? <small>Proyección provisional: \{money\(b\.projection\.projectedNet\)\}<\/small>/);
  assert.match(src,/\{missingCuts\} \{mixed\?"registros faltantes"/);
});
