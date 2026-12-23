import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BRANDS, currentPeriodMexicoCity, validPeriod, summarizePacas } from '../lib/pacas.mjs';

const row = (date, visits, sales = '0.00') => ({ date, visits,
  brands: BRANDS.map(brand => ({ brand, prospects: 0, sales, viralVideos: 0, views: 0 })) });
test('date period changes in CDMX at the correct month boundary', () => {
  assert.equal(currentPeriodMexicoCity(new Date('2027-01-01T05:59:59Z')), '2026-12');
  assert.equal(currentPeriodMexicoCity(new Date('2027-01-01T06:00:00Z')), '2027-01');
  for (const bad of ['0000-01','2026-00','2026-13','2026-1','2026-12-01',null]) assert.equal(validPeriod(bad),false);
});
test('missing vs reported zero, including target zero and no progress denominator', () => {
  const absent=summarizePacas('2026-11',[],null);
  assert.equal(absent.daysReported,0); assert.equal(absent.totals.sales,null); assert.equal(absent.target,null);
  assert.ok(absent.brands.every(brand=>brand.sales===null));
  const zero=summarizePacas('2026-11',[row('2026-11-01',0)],'0');
  assert.equal(zero.daysReported,1); assert.equal(zero.totals.sales,0); assert.equal(zero.totals.visits,0);
  assert.equal(zero.target,0); assert.equal(zero.progress,null);
  assert.equal(summarizePacas('2026-11',[row('2026-11-01',0)],'1.00').progress,0);
});
test('global afluencia counted once, sum reported views and sales precisely', () => {
  const first=row('2026-11-01',15,'0.10'); const second=row('2026-11-02',20,'0.20');
  first.brands[0].prospects=2; first.brands[1].viralVideos=1; second.brands[2].views=8; first.brands[2].views=7;
  const data=summarizePacas('2026-11',[first,second],'2.40');
  assert.equal(data.totals.visits,35); assert.equal(data.totals.sales,1.2); assert.equal(data.progress,50);
  assert.equal(data.totals.prospects,2); assert.equal(data.totals.viralVideos,1); assert.equal(data.totals.views,15);
  assert.equal(data.brands[2].sales,.3); assert.ok(data.brands.every(brand=>!('visits' in brand)));
});
test('invalid or incomplete source data must not infer zero', () => {
  const malformed=row('2026-11-01',0); malformed.brands.pop();
  assert.throws(()=>summarizePacas('2026-11',[malformed],null));
  assert.throws(()=>summarizePacas('2026-11',[row('2026-12-01',0)],null));
  assert.throws(()=>summarizePacas('2026-11',[row('2026-11-01',0),row('2026-11-01',0)],null));
  const nulls=row('2026-11-01',0); nulls.brands[0].sales=null;
  assert.throws(()=>summarizePacas('2026-11',[nulls],null));
});
test('BI query uses only the new read-only contract, no fallback historical sources', () => {
  const route=readFileSync(new URL('../app/api/pacas/route.js',import.meta.url),'utf8');
  assert.match(route,/process\.env\.PACAS_DATABASE_URL/);
  assert.match(route,/verifySessionToken/);
  assert.match(route,/pacas_operativo\.daily/);
  assert.match(route,/pacas_operativo\.brand_daily/);
  assert.match(route,/pacas_operativo\.monthly_target/);
  assert.doesNotMatch(route,/process\.env\.DATABASE_URL|office_id|pacas_daily_sales|bsale|pacas_daily_inputs|INSERT INTO|DELETE FROM/i);
});
