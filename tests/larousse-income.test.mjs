import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateIncome,incomeGroups,incomeCsv} from '../lib/larousse-income.mjs';
const id=n=>'90000000-0000-4000-8000-'+String(n).padStart(12,'0');
const month='2026-12';
const row=(n,branch,date,approved,patch={})=>({cut_id:id(n+100),revision_id:id(n+200),branch_id:id(branch),
  date,approved,cash_system:'10.01',credit:'2.01',debit:'3.02',amex:'4.03',...patch});
const fixture={schema:'finance-bi-income-v1',month,queried_at:'2026-12-23T21:00:00Z',branches:[id(1),id(2),id(3)],
  rows:[row(1,1,'2026-12-01',true),row(2,2,'2026-12-01',true),
    row(3,1,'2026-12-02',false),row(4,2,'2026-12-02',true),
    row(5,1,'2026-12-03',false),row(6,2,'2026-12-03',false,{cash_system:null,credit:null,debit:null,amex:null}),
    row(7,1,'2026-12-04',true,{cash_system:'0',credit:'0',debit:'0',amex:'0'}),
    row(8,1,'2026-12-05',true,{cash_system:'9999999999999999.99',credit:'0.01',debit:'0',amex:'0'})]};
test('income grouping and csv preserve approved split, selection, exact cents, missing and zero',()=>{
  const data=validateIncome(fixture,month),groups=incomeGroups(data,[id(1),id(2)]);
  assert.deepEqual(groups.map(g=>[g.date,g.approved,g.total,g.known,g.cuts]),[
    ['2026-12-01',true,3814n,2,2],
    ['2026-12-02',true,1907n,1,1],['2026-12-02',false,1907n,1,1],
    ['2026-12-03',false,null,1,2],['2026-12-04',true,0n,1,1],
    ['2026-12-05',true,1000000000000000000n,1,1]]);
  assert.deepEqual(groups[0].values,[2002n,402n,604n,806n]);
  assert.deepEqual(groups[3].values,[null,null,null,null]);
  assert.equal(incomeGroups(data,[id(1)])[2].total,1907n);
  assert.deepEqual(incomeGroups(data,[id(3)]),[]);
  assert.deepEqual(incomeGroups(data,[]),[]);
  assert.equal(incomeGroups(data,[id(999)]),null);
  const csv=incomeCsv(groups);
  assert.ok(csv.startsWith('\uFEFFFecha,Estado,Efectivo,Crédito,Débito,AMEX,Total,Cortes con desglose,Cortes registrados\r\n'));
  assert.ok(csv.includes('2026-12-01,Aprobados,20.02,4.02,6.04,8.06,38.14,2,2\r\n'));
  assert.ok(csv.includes('2026-12-03,No aprobados,,,,,,1,2\r\n'));
  assert.ok(csv.includes('2026-12-04,Aprobados,0.00,0.00,0.00,0.00,0.00,1,1\r\n'));
  assert.ok(csv.includes('10000000000000000.00'));
});
test('income rejects invalid identity, scope, day, duplicates and partial channels',()=>{
  for(const mutate of [
    d=>d.branches.push(id(1)),
    d=>d.rows.push({...d.rows[0],cut_id:id(900),revision_id:id(901)}),
    d=>d.rows.push({...d.rows[0],date:'2026-12-20',revision_id:id(901)}),
    d=>d.rows.push({...d.rows[0],date:'2026-12-20',cut_id:id(901)}),
    d=>d.rows[0].branch_id=id(999),
    d=>d.rows[0].date='2026-12-32',
    d=>d.rows[0].date='2026-11-01',
    d=>d.rows[0].cash_system='-1',
    d=>d.rows[0].credit=2,
    d=>d.rows[0].credit=null,
    d=>delete d.rows[0].credit,
    d=>d.rows[0].amex='1.001',
    d=>d.rows[0].approved='false',
    d=>d.rows[0].revision_id=null,
  ]){
    const d=structuredClone(fixture);mutate(d);assert.throws(()=>validateIncome(d,month));
  }
  const d=structuredClone(fixture);d.rows[0].private='secret';
  assert.ok(!Object.hasOwn(validateIncome(d,month).rows[0],'private'));
});
