import { cents } from "./larousse.mjs";

export const PACAS_ID="pacas:operativo";
export const PACAS_START="2026-12-23";
export const PACAS_NAME="Pacas MX";
export const isPacasRow=row=>row?.branch_id===PACAS_ID&&row.source_kind==="PACAS_CAPTURE";
export const isOpsRow=row=>row?.source_kind==="OPS"&&row.historical===false;
export const reportableOps=row=>isOpsRow(row)&&["APPROVED","PENDING_REVIEW","CORRECTION_REQUESTED"].includes(row.state);
export const isCommercialRow=row=>reportableOps(row)||isPacasRow(row);
export const comparableActivityRow=row=>!isPacasRow(row);
const isDate=value=>typeof value==="string"&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
export const includesPacas=month=>typeof month==="string"&&month>=PACAS_START.slice(0,7);
const normalizeMoney=value=>cents(value)!==null?value:null;
function validUnits(value){return typeof value==="string"&&/^\d{1,12}$/.test(value);}
export function validatePacasCommercial(data,month){
  if(data?.schema!=="pacas-commercial-capture-v1"||data.month!==month||!Array.isArray(data.rows)||data.rows.length>31||
    (data.target!==null&&normalizeMoney(data.target)===null))throw Error("INVALID_PACAS_SOURCE");
  const seen=new Set();
  const rows=data.rows.map(row=>{
    if(!isDate(row.date)||!row.date.startsWith(month+"-")||row.date<PACAS_START||seen.has(row.date)||
      row.brands!==4||normalizeMoney(row.net_sales)===null||!validUnits(row.footfall))throw Error("INVALID_PACAS_ROW");
    seen.add(row.date);
    // A capture is deliberately not a Finance cut or an approved OPS revision.
    return {branch_id:PACAS_ID,date:row.date,source_kind:"PACAS_CAPTURE",historical:false,
      net_sales:row.net_sales,footfall:row.footfall,tickets:null,pieces:null};
  });
  return {schema:data.schema,month,rows,target:data.target};
}
export function composeCommercial(finance,pacas,scope=""){
  const active=includesPacas(finance.month);
  if(!active&&scope!==PACAS_ID)return finance;
  if(scope&&scope!==PACAS_ID)return finance;
  const available=pacas!==null&&active;
  const branch={id:PACAS_ID,name:PACAS_NAME,coverage_status:available||!active?"KNOWN":"UNAVAILABLE",
    ...(available||!active?{required_from:PACAS_START}:{})};
  if(finance.branches.some(b=>b.id===PACAS_ID))throw Error("PACAS_ID_COLLISION");
  return {...finance,schema:"bi-commercial-composed-v1",
    branches:[...finance.branches,branch],
    rows:[...(scope===PACAS_ID?[]:finance.rows),...(available?pacasRows(pacas):[])],
    targets:[...(scope===PACAS_ID?[]:finance.targets),{branch_id:PACAS_ID,amount:available?pacas.target:null}],
    pacasStatus:!active?"PRE_VIGENCIA":available?"AVAILABLE":"UNAVAILABLE",
  };
}
function pacasRows(data){return data.rows;}
export function mergeCommercialCatalogs(catalogs,merge){
  const merged=merge(catalogs.map(catalog=>catalog.filter(b=>b.id!==PACAS_ID)));
  const pacas=catalogs.flatMap(catalog=>catalog.filter(b=>b.id===PACAS_ID));
  if(pacas.length){
    const known=pacas.every(b=>b.coverage_status==="KNOWN");
    merged.push({id:PACAS_ID,name:PACAS_NAME,coverage_status:known?"KNOWN":"UNAVAILABLE",
      ...(known?{required_from:PACAS_START}:{})});
  }
  return merged;
}
