import { cents } from './larousse.mjs';

export const incomeChannels=['cash_system','credit','debit','amex'];
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
export const validIncomeMonth=v=>typeof v==='string'&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(v);
const validDay=(v,month)=>typeof v==='string'&&v.startsWith(month+'-')&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
  Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const amount=v=>typeof v==='string'&&/^\d{1,16}(\.\d{1,2})?$/.test(v);

export function validateIncome(data,month){
  if(!validIncomeMonth(month)||data?.schema!=='finance-bi-income-v1'||data.month!==month||
    typeof data.queried_at!=='string'||!Number.isFinite(Date.parse(data.queried_at))||
    !Array.isArray(data.branches)||data.branches.length>100||data.branches.some(id=>!uuid(id))||
    new Set(data.branches).size!==data.branches.length||!Array.isArray(data.rows)||data.rows.length>10000)
    throw Error('INVALID_INCOME');
  const sources=new Set(data.branches),cuts=new Set(),revs=new Set(),pairs=new Set();
  const rows=data.rows.map(r=>{
    if(!r||!uuid(r.cut_id)||cuts.has(r.cut_id)||!sources.has(r.branch_id)||
      !validDay(r.date,month)||typeof r.approved!=='boolean'||
      (r.revision_id!==null&&(!uuid(r.revision_id)||revs.has(r.revision_id)))||
      pairs.has(r.branch_id+':'+r.date))
      throw Error('INVALID_INCOME_ROW');
    const values=incomeChannels.map(k=>r[k]);
    if(!(values.every(v=>v===null)||(r.revision_id!==null&&values.every(amount))))
      throw Error('INVALID_INCOME_CHANNELS');
    cuts.add(r.cut_id);if(r.revision_id!==null)revs.add(r.revision_id);
    pairs.add(r.branch_id+':'+r.date);
    return {cut_id:r.cut_id,revision_id:r.revision_id,branch_id:r.branch_id,date:r.date,
      approved:r.approved,...Object.fromEntries(incomeChannels.map(k=>[k,r[k]]))};
  });
  return {schema:data.schema,month,queried_at:data.queried_at,branches:data.branches,rows};
}

export function incomeGroups(data,selectedIds){
  if(!data)return null;
  const selected=new Set(selectedIds);
  if([...selected].some(id=>!data.branches.includes(id)))return null;
  const groups=new Map();
  for(const r of data.rows){
    if(!selected.has(r.branch_id))continue;
    const key=r.date+':'+r.approved;
    if(!groups.has(key))groups.set(key,{date:r.date,approved:r.approved,cuts:0,known:0,sums:incomeChannels.map(()=>0n)});
    const g=groups.get(key);g.cuts++;
    const amounts=incomeChannels.map(k=>cents(r[k]));
    if(amounts.every(v=>v!==null)){g.known++;amounts.forEach((v,i)=>g.sums[i]+=v);}
  }
  return [...groups.values()].sort((a,b)=>a.date.localeCompare(b.date)||Number(b.approved)-Number(a.approved))
    .map(({sums,...g})=>({...g,values:g.known===g.cuts?sums:sums.map(()=>null),
      total:g.known===g.cuts?sums.reduce((a,b)=>a+b,0n):null}));
}
const decimal=v=>v===null?'':(v/100n).toString()+'.'+(v%100n).toString().padStart(2,'0');
export const incomeStatus=approved=>approved?'Aprobados':'No aprobados';
export function incomeCsv(groups){
  return '\uFEFF'+[['Fecha','Estado','Efectivo','Crédito','Débito','AMEX','Total','Cortes con desglose','Cortes registrados'],
    ...groups.map(g=>[g.date,incomeStatus(g.approved),...g.values.map(decimal),decimal(g.total),g.known,g.cuts])]
    .map(row=>row.join(',')).join('\r\n')+'\r\n';
}
